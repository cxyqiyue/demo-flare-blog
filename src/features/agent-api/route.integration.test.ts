import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DB, getDb } from "@/lib/db";
import { PostsTable, session, user } from "@/lib/db/schema";
import { type AutomationIdentity, AutomationStore } from "./automation";
import { KeyInputSchema } from "./contracts";
import { AgentConnectionStore } from "./store";

vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(async () => ({})),
  getSiteConfig: vi.fn(async () => ({})),
}));

import { agentApiRoute } from "./route";

// Linux CI only: real Hono, Better Auth, Web Crypto and Worker D1 transactions.
// This suite is intentionally not executed by vitest.node.config.ts.
describe("article automation HTTP on Worker D1", () => {
  let db: DB;
  let env: Env;
  let store: AgentConnectionStore;
  let auto: AutomationStore;
  let ctx: ReturnType<typeof createExecutionContext>;
  let rootCookie: string;
  const origin = "http://localhost:3000";
  const secret = "agent-worker-test-secret-with-at-least-32-characters";
  beforeEach(async () => {
    env = {
      ...workerEnv,
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: origin,
      ADMIN_EMAIL: "root@example.com",
      DOMAIN: "example.com",
      ENVIRONMENT: "test",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      RATE_LIMITER: {
        idFromName: (id: string) => id,
        get: () => ({ checkLimit: async () => ({ allowed: true }) }),
      },
    } as unknown as Env;
    db = getDb(env);
    store = new AgentConnectionStore(env.DB, env.ADMIN_EMAIL);
    auto = new AutomationStore(env.DB);
    ctx = createExecutionContext();
    rootCookie = await actor("root", null, env.ADMIN_EMAIL);
  });
  afterEach(async () => {
    await waitOnExecutionContext(ctx);
  });
  async function actor(
    id: string,
    role: string | null = "admin",
    email = `${id}@example.com`,
  ) {
    await db
      .insert(user)
      .values({ id, role, email, name: id, emailVerified: true });
    const token = `agent-worker-session-${id}`;
    await db.insert(session).values({
      id: token,
      token,
      userId: id,
      expiresAt: new Date(Date.now() + 3600000),
      updatedAt: new Date(),
    });
    return `better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`;
  }
  async function request(
    path: string,
    options: {
      method?: string;
      token?: string;
      cookie?: string;
      json?: unknown;
      sameOrigin?: boolean;
    } = {},
  ) {
    const headers = new Headers({ "CF-Connecting-IP": "192.0.2.9" });
    if (options.token !== undefined)
      headers.set("authorization", `Bearer ${options.token}`);
    if (options.cookie) headers.set("cookie", options.cookie);
    if (options.json !== undefined)
      headers.set("content-type", "application/json");
    if (options.sameOrigin) headers.set("origin", origin);
    return agentApiRoute.request(
      new Request(`${origin}${path}`, {
        method: options.method ?? "GET",
        headers,
        body:
          options.json === undefined ? undefined : JSON.stringify(options.json),
      }),
      undefined,
      env,
      ctx,
    );
  }
  const input = (scopes = ["posts:read", "posts:write"]) =>
    KeyInputSchema.parse({
      name: "worker",
      scopes,
      requestId: crypto.randomUUID(),
    });
  async function mint(scopes = ["posts:read", "posts:write"]) {
    let policy = await auto.policy();
    if (policy.mode === "off")
      policy = await auto.setMode("api", policy.generation);
    const result = await store.mint("root", input(scopes));
    const binding = await auto.bind("key", result.key.id, policy);
    return {
      ...result,
      identity: {
        ownerId: "root",
        keyId: result.key.id,
        ...binding,
      } satisfies AutomationIdentity,
    };
  }
  async function post(identity?: AutomationIdentity) {
    const result = (
      await db
        .insert(PostsTable)
        .values({
          title: "Private",
          slug: `private-worker-${crypto.randomUUID()}`,
          authorId: "root",
          visibility: "private",
          saveToken: "worker-token",
        })
        .returning()
    )[0];
    if (identity) await auto.recordDraft(identity, result.id);
    return result;
  }
  it("defaults off, rejects legacy credentials and never elevates a key with a browser cookie", async () => {
    expect(await auto.policy()).toEqual({ mode: "off", generation: 0 });
    const legacy = await store.mint("root", input());
    expect((await request("/posts", { token: legacy.token })).status).toBe(401);
    const key = await mint(["posts:read"]);
    const spec = await request("/spec");
    expect(spec.status).toBe(200);
    expect(spec.headers.get("cache-control")).toContain("no-store");
    expect(
      (
        await request("/posts", {
          method: "POST",
          token: key.token,
          cookie: rootCookie,
          json: { title: "forbidden" },
        })
      ).status,
    ).toBe(403);
    expect((await request("/posts", { cookie: rootCookie })).status).toBe(401);
    expect(
      (
        await request("/connections/keys", {
          token: key.token,
          cookie: rootCookie,
        })
      ).status,
    ).toBe(403);
    await db
      .update(user)
      .set({ email: "former-root@example.com", role: "admin" })
      .where(eq(user.id, "root"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    await db
      .update(user)
      .set({ email: env.ADMIN_EMAIL, banned: true, banExpires: null })
      .where(eq(user.id, "root"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
  });
  it("rejects ordinary administrators at both browser and SQL boundaries", async () => {
    const cookie = await actor("editor");
    await expect(store.mint("editor", input())).rejects.toMatchObject({
      code: "ISSUANCE_NOT_ALLOWED",
    });
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie,
          sameOrigin: true,
          json: input(),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("/connections/policy", {
          method: "PUT",
          cookie,
          sameOrigin: true,
          json: { mode: "api", expectedGeneration: 0 },
        })
      ).status,
    ).toBe(403);
  });
  it("requires current save tokens and an exact browser grant for historical edits", async () => {
    const key = await mint();
    const article = await post();
    expect(
      (await request(`/posts/${article.id}`, { token: key.token })).status,
    ).toBe(200);
    expect(
      (
        await request(`/posts/${article.id}`, {
          method: "PATCH",
          token: key.token,
          json: { data: { title: "next" } },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(`/posts/${article.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: "stale", data: { title: "next" } },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(`/posts/${article.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: article.saveToken, data: { title: "next" } },
        })
      ).status,
    ).toBe(403);
    const grant = await auto.approve(key.identity, {
      postId: article.id,
      saveToken: article.saveToken,
      action: "update",
    });
    const outcomes = await Promise.all(
      ["first", "second"].map((title) =>
        request(`/posts/${article.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            saveToken: article.saveToken,
            approvalId: grant.id,
            data: { title },
          },
        }),
      ),
    );
    expect(outcomes.filter((response) => response.status === 200)).toHaveLength(
      1,
    );
    expect(
      outcomes.filter((response) => [403, 409].includes(response.status)),
    ).toHaveLength(1);
  });
  it("invalidates bindings, grants and draft provenance when a mode generation changes", async () => {
    const key = await mint();
    const article = await post(key.identity);
    const grant = await auto.approve(key.identity, {
      postId: article.id,
      saveToken: article.saveToken,
      action: "delete",
    });
    await auto.setMode("skill", 1);
    expect(
      (await request(`/posts/${article.id}`, { token: key.token })).status,
    ).toBe(401);
    const replacement = await mint();
    expect(
      (
        await request(`/posts/${article.id}`, {
          method: "DELETE",
          token: replacement.token,
          json: { saveToken: article.saveToken, approvalId: grant.id },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/posts/${article.id}`, {
          method: "PATCH",
          token: replacement.token,
          json: {
            saveToken: article.saveToken,
            data: { title: "old provenance" },
          },
        })
      ).status,
    ).toBe(403);
  });
  it("safely cancels a not-found intent and permits only owner recovery after removal", async () => {
    const key = await mint();
    const requestId = crypto.randomUUID();
    expect(
      (
        await request(`/connections/receipts/${requestId}/cancel`, {
          method: "POST",
          cookie: rootCookie,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/connections/receipts/${requestId}/cancel`, {
          method: "POST",
          cookie: rootCookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    await expect(
      store.mint("root", KeyInputSchema.parse({ name: "delayed", requestId })),
    ).rejects.toMatchObject({ code: "RECEIPT_EXISTS" });
    await db
      .update(user)
      .set({ email: "former-root@example.com", role: "admin" })
      .where(eq(user.id, "root"));
    expect(
      (
        await request(`/connections/keys/${key.key.id}`, {
          method: "DELETE",
          cookie: rootCookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie: rootCookie,
          sameOrigin: true,
          json: input(),
        })
      ).status,
    ).toBe(403);
  });
  it("compensates an exchange if super-admin eligibility changes after D1 commits", async () => {
    const policy = await auto.setMode("api", 0);
    const pair = await store.createPairing("root", input());
    await auto.bind("pairing", pair.pairing.id, policy);
    const batch = env.DB.batch.bind(env.DB);
    env.DB = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        const result = await batch(statements);
        await db
          .update(user)
          .set({ email: "former-root@example.com", role: "admin" })
          .where(eq(user.id, "root"));
        return result;
      },
    } as unknown as D1Database;
    const response = await request("/pairing/exchange", {
      method: "POST",
      json: { code: pair.code, requestId: crypto.randomUUID() },
    });
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("afk_");
    const keys = await store.listKeys("root");
    expect(keys).toHaveLength(1);
    expect(keys[0].revokedAt).not.toBeNull();
    expect((await store.getPairing("root", pair.pairing.id))?.state).toBe(
      "failed",
    );
  });
});

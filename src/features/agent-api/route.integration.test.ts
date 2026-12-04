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
import { KeyInputSchema } from "./contracts";
import { AgentConnectionStore } from "./store";

vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(async () => ({})),
  getSiteConfig: vi.fn(async () => ({})),
}));

import { agentApiRoute } from "./route";

// Linux Worker suite only. Hono, Better Auth, Web Crypto, and D1 are the real implementations.
// RateLimiter responses are deterministic here; the existing Durable Object suite checks its algorithm.
describe("Agent HTTP on Worker D1", () => {
  let db: DB;
  let env: Env;
  let store: AgentConnectionStore;
  let ctx: ReturnType<typeof createExecutionContext>;
  const origin = "http://localhost:3000";
  const secret = "agent-worker-test-secret-with-at-least-32-characters";
  beforeEach(() => {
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
    ctx = createExecutionContext();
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
  const mint = (
    id: string,
    scopes = ["posts:read", "posts:write"] as ("posts:read" | "posts:write")[],
  ) =>
    store.mint(
      id,
      KeyInputSchema.parse({
        name: "worker",
        scopes,
        requestId: crypto.randomUUID(),
      }),
    );
  it("returns uncached discovery and never elevates a supplied key with a super-admin cookie", async () => {
    const root = await actor("root", null, env.ADMIN_EMAIL);
    await actor("editor");
    const key = await mint("editor", ["posts:read"]);
    const spec = await request("/spec");
    expect(spec.status).toBe(200);
    expect(spec.headers.get("cache-control")).toContain("no-store");
    expect(
      (
        await request("/posts", {
          method: "POST",
          token: key.token,
          cookie: root,
          json: { title: "forbidden" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await request("/capabilities", { token: "invalid", cookie: root }))
        .status,
    ).toBe(401);
    expect(
      (await request("/connections/keys", { token: key.token, cookie: root }))
        .status,
    ).toBe(403);
    await db.update(user).set({ role: null }).where(eq(user.id, "editor"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    await db
      .update(user)
      .set({ role: "admin", banned: true, banExpires: null })
      .where(eq(user.id, "editor"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
  });
  it("preserves ownership and requires current save tokens before every Post mutation", async () => {
    await actor("editor");
    await actor("other");
    const key = await mint("editor");
    const post = (
      await db
        .insert(PostsTable)
        .values({
          title: "Private",
          slug: "private-worker",
          authorId: "other",
          visibility: "private",
          saveToken: "worker-token",
        })
        .returning()
    )[0];
    expect(
      (await request(`/posts/${post.id}`, { token: key.token })).status,
    ).toBe(404);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: post.saveToken },
        })
      ).status,
    ).toBe(403);
    await db
      .update(PostsTable)
      .set({ authorId: "editor" })
      .where(eq(PostsTable.id, post.id));
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: { data: { title: "next" } },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: "stale", data: { title: "next" } },
        })
      ).status,
    ).toBe(409);
  });
  it("safely cancels a not-found intent and lets a demoted owner revoke but not mint", async () => {
    const cookie = await actor("editor");
    const key = await mint("editor");
    const requestId = crypto.randomUUID();
    expect(
      (
        await request(`/connections/receipts/${requestId}/cancel`, {
          method: "POST",
          cookie,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/connections/receipts/${requestId}/cancel`, {
          method: "POST",
          cookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    await expect(
      store.mint(
        "editor",
        KeyInputSchema.parse({ name: "delayed", requestId }),
      ),
    ).rejects.toMatchObject({ code: "RECEIPT_EXISTS" });
    await db.update(user).set({ role: null }).where(eq(user.id, "editor"));
    expect(
      (
        await request(`/connections/keys/${key.key.id}`, {
          method: "DELETE",
          cookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie,
          sameOrigin: true,
          json: { name: "no", requestId: crypto.randomUUID() },
        })
      ).status,
    ).toBe(403);
  });
  it("compensates a key if the owner is demoted after the exchange batch commits", async () => {
    await actor("editor");
    const pair = await store.createPairing(
      "editor",
      KeyInputSchema.parse({ name: "race", requestId: crypto.randomUUID() }),
    );
    const batch = env.DB.batch.bind(env.DB);
    env.DB = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        const result = await batch(statements);
        await db.update(user).set({ role: null }).where(eq(user.id, "editor"));
        return result;
      },
    } as unknown as D1Database;
    const response = await request("/pairing/exchange", {
      method: "POST",
      json: { code: pair.code, requestId: crypto.randomUUID() },
    });
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("afk_");
    const keys = await store.listKeys("editor");
    expect(keys).toHaveLength(1);
    expect(keys[0].revokedAt).not.toBeNull();
    expect((await store.getPairing("editor", pair.pairing.id))?.state).toBe(
      "failed",
    );
  });
});

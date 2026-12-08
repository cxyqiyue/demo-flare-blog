import { makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ArticleAction,
  type AutomationIdentity,
  AutomationStore,
} from "./automation";
import { AGENT_SCOPES, type AgentScope, KeyInputSchema } from "./contracts";
import { AgentConnectionStore } from "./store";

vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(async () => ({})),
  getSiteConfig: vi.fn(async () => ({})),
}));

import { MomentsTable, PostsTable, session, user } from "@/lib/db/schema";
import { postFields } from "./adapters";
import { agentApiRoute } from "./route";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });
let fixture: ReturnType<typeof createNodeD1>;
let env: Env;
let store: AgentConnectionStore;
let auto: AutomationStore;
let pending: Promise<unknown>[];
let limited: string | null;
let calls: string[];
let rootCookie: string;
let ctx: ExecutionContext;
const origin = "http://localhost:3000";
const secret = "agent-route-local-test-secret-with-at-least-32-chars";
beforeEach(async () => {
  fixture = createNodeD1();
  pending = [];
  limited = null;
  calls = [];
  env = {
    DB: fixture.binding,
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: origin,
    ADMIN_EMAIL: "root@example.com",
    DOMAIN: "example.com",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
    ENVIRONMENT: "test",
    RATE_LIMITER: {
      idFromName: (id: string) => id,
      get: (name: string) => ({
        checkLimit: async () => {
          calls.push(name);
          return name === limited
            ? { allowed: false, retryAfterMs: 1250 }
            : { allowed: true };
        },
      }),
    },
    KV: { get: async () => null, put: async () => {}, delete: async () => {} },
    POST_AUTO_SNAPSHOT_WORKFLOW: {
      create: async () => ({ id: "snapshot-test" }),
    },
    POST_PROCESS_WORKFLOW: { create: async () => ({ id: "workflow-test" }) },
    QUEUE: { send: async () => {} },
  } as unknown as Env;
  ctx = {
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  store = new AgentConnectionStore(env.DB, env.ADMIN_EMAIL);
  auto = new AutomationStore(env.DB);
  vi.stubGlobal("caches", {
    default: {
      match: async () => undefined,
      put: async () => {},
      delete: async () => true,
    },
  });
  rootCookie = await actor("root", null, env.ADMIN_EMAIL);
});
afterEach(async () => {
  await Promise.allSettled(pending);
  fixture.close();
  vi.unstubAllGlobals();
});
async function actor(
  id: string,
  role: string | null = "admin",
  email = `${id}@example.com`,
) {
  await fixture.db
    .insert(user)
    .values({ id, role, email, name: id, emailVerified: true });
  const token = `agent-test-session-${id}`;
  await fixture.db.insert(session).values({
    id: token,
    token,
    userId: id,
    expiresAt: new Date(Date.now() + 3600000),
    updatedAt: new Date(),
  });
  return `better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`;
}
const keyInput = (scopes: AgentScope[] = [...AGENT_SCOPES], lifetime: "finite" | "permanent" = "finite") =>
  KeyInputSchema.parse({
    name: "route test",
    scopes,
    requestId: crypto.randomUUID(),
    ...(lifetime === "permanent" ? { expiresIn: { unit: "permanent" } } : {}),
  });
async function keyFor(scopes: AgentScope[] = [...AGENT_SCOPES], lifetime: "finite" | "permanent" = "finite") {
  let policy = await auto.policy();
  if (policy.mode === "off")
    policy = await auto.setMode("api", policy.generation);
  const result = await store.mint("root", keyInput(scopes, lifetime));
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
async function request(
  path: string,
  opts: {
    method?: string;
    token?: string;
    cookie?: string;
    json?: unknown;
    raw?: BodyInit;
    headers?: Record<string, string>;
    sameOrigin?: boolean;
  } = {},
) {
  const headers = new Headers({
    "CF-Connecting-IP": "192.0.2.1",
    ...opts.headers,
  });
  if (opts.token !== undefined)
    headers.set("authorization", `Bearer ${opts.token}`);
  if (opts.cookie) headers.set("cookie", opts.cookie);
  if (opts.json !== undefined) headers.set("content-type", "application/json");
  if (opts.sameOrigin) headers.set("origin", origin);
  return agentApiRoute.request(
    new Request(`${origin}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.raw,
    }),
    undefined,
    env,
    ctx,
  );
}
const payload = async <T = Record<string, unknown>>(response: Response) =>
  response.json() as Promise<{ ok: boolean; data: T; error: { code: string } }>;
async function ownPost(identity?: AutomationIdentity, owner = "root") {
  const post = (
    await fixture.db
      .insert(PostsTable)
      .values({
        title: "Draft title",
        slug: `draft-${crypto.randomUUID()}`,
        authorId: owner,
        saveToken: "original-token",
        visibility: "private",
        contentJson: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "original body" }],
            },
          ],
        },
      })
      .returning()
  )[0];
  if (identity) await auto.recordDraft(identity, post.id);
  return post;
}
async function approve(
  keyId: string,
  postId: number,
  saveToken: string,
  action: ArticleAction,
  revisionId?: number,
) {
  const response = await request("/connections/approvals", {
    method: "POST",
    cookie: rootCookie,
    sameOrigin: true,
    json: {
      keyId,
      postId,
      saveToken,
      action,
      ...(revisionId === undefined ? {} : { revisionId }),
    },
  });
  expect(response.status).toBe(201);
  return (await payload<{ id: string }>(response)).data.id;
}

describe("real Agent HTTP authentication and capability boundaries", () => {
  it("serves anonymous discovery with uncached errors, but cookies never authorize article data", async () => {
    expect((await request("/spec")).status).toBe(200);
    for (const path of ["/capabilities", "/posts", "/posts/1"]) {
      const denied = await request(path, { cookie: rootCookie });
      expect(denied.status).toBe(401);
      expect(denied.headers.get("cache-control")).toContain("no-store");
      expect(denied.headers.get("cloudflare-cdn-cache-control")).toContain(
        "no-store",
      );
    }
    expect((await request("/missing")).status).toBe(404);
  });
  it("defaults off and rejects legacy unbound keys even after API mode is enabled", async () => {
    expect(await auto.policy()).toEqual({ mode: "off", generation: 0 });
    const key = await store.mint("root", keyInput());
    expect((await request("/posts", { token: key.token })).status).toBe(401);
    await auto.setMode("api", 0);
    expect(
      (await request("/posts", { token: key.token, cookie: rootCookie }))
        .status,
    ).toBe(401);
  });
  it.each(["finite", "permanent"] as const)("rejects unknown, malformed, expired and revoked %s keys despite a super-admin cookie", async (lifetime) => {
    const key = await keyFor([...AGENT_SCOPES], lifetime);
    expect(key.key.expiresAt === null).toBe(lifetime === "permanent");
    for (const token of [
      "invalid",
      key.token.slice(0, -1) + (key.token.endsWith("a") ? "b" : "a"),
    ])
      expect(
        (await request("/capabilities", { token, cookie: rootCookie })).status,
      ).toBe(401);
    await store.revoke("root", key.key.id);
    expect(
      (await request("/capabilities", { token: key.token, cookie: rootCookie }))
        .status,
    ).toBe(401);
    const expired = await keyFor();
    await env.DB.prepare(
      "UPDATE agent_api_keys SET created_at=?,expires_at=? WHERE id=?",
    )
      .bind(Date.now() - 86400000, Date.now() - 1, expired.key.id)
      .run();
    expect(
      (
        await request("/capabilities", {
          token: expired.token,
          cookie: rootCookie,
        })
      ).status,
    ).toBe(401);
  });
  it("cannot borrow write scope from a browser cookie and exposes the super-admin article read boundary", async () => {
    const key = await keyFor(["posts:read"]);
    expect(
      (
        await request("/posts", {
          method: "POST",
          token: key.token,
          cookie: rootCookie,
          json: { title: "ATTACK" },
        })
      ).status,
    ).toBe(403);
    expect(await fixture.db.select().from(PostsTable)).toEqual([]);
    expect(
      (await payload(await request("/capabilities", { token: key.token }))).data
        .ownership,
    ).toBe("all");
  });
  it("rejects ordinary administrators for minting, policy changes, approvals and browser article inspection", async () => {
    const cookie = await actor("editor");
    await expect(store.mint("editor", keyInput())).rejects.toMatchObject({
      code: "ISSUANCE_NOT_ALLOWED",
    });
    for (const [path, method, json] of [
      ["/connections/keys", "POST", keyInput()],
      ["/connections/pairings", "POST", keyInput()],
      ["/connections/policy", "GET", undefined],
      ["/connections/policy", "PUT", { mode: "api", expectedGeneration: 0 }],
      ["/connections/posts/1", "GET", undefined],
      [
        "/connections/approvals",
        "POST",
        { keyId: "a".repeat(24), postId: 1, saveToken: "x", action: "update" },
      ],
    ] as const)
      expect(
        (await request(path, { method, cookie, sameOrigin: true, json }))
          .status,
      ).toBe(403);
  });
  it.each(["finite", "permanent"] as const)("rechecks super-admin email and permanent bans for every %s key request", async (lifetime) => {
    const key = await keyFor([...AGENT_SCOPES], lifetime);
    expect(key.key.expiresAt === null).toBe(lifetime === "permanent");
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      200,
    );
    await fixture.db
      .update(user)
      .set({ email: "former-root@example.com", role: "admin" })
      .where(eq(user.id, "root"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    await fixture.db
      .update(user)
      .set({ email: env.ADMIN_EMAIL, banned: true, banExpires: null })
      .where(eq(user.id, "root"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    await fixture.db
      .update(user)
      .set({ banExpires: new Date(Date.now() - 60000) })
      .where(eq(user.id, "root"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      200,
    );
  });
  it("never advertises removed domains and requires article write scope for upload/assignment", async () => {
    const key = await keyFor(["taxonomy:read", "media:write"]);
    const capabilities = (
      await payload<{
        operations: { operationId: string; available: boolean }[];
      }>(await request("/capabilities", { token: key.token }))
    ).data;
    expect(
      capabilities.operations.find(
        (row) => row.operationId === "assignTaxonomy",
      )?.available,
    ).toBe(false);
    expect(
      capabilities.operations.find(
        (row) => row.operationId === "uploadPostMedia",
      )?.available,
    ).toBe(false);
    expect(capabilities.operations.map((row) => row.operationId)).not.toEqual(
      expect.arrayContaining([
        "createTag",
        "deleteMedia",
        "createMoment",
        "listComments",
      ]),
    );
    expect(capabilities).toMatchObject({
      globalConfig: false,
      users: false,
      categoryMutations: false,
      mintKeys: false,
      createPairing: false,
      historicalApprovalRequired: true,
      batchWrites: false,
    });
  });
  it("forbids connection management with any Authorization header", async () => {
    const key = await keyFor();
    for (const [path, method, json] of [
      ["/connections/keys", "GET", undefined],
      ["/connections/keys", "POST", keyInput()],
      ["/connections/pairings", "POST", keyInput()],
      ["/pairing/exchange", "POST", {}],
      ["/connections/policy", "GET", undefined],
      ["/connections/policy", "PUT", { mode: "off", expectedGeneration: 1 }],
      ["/connections/approvals", "GET", undefined],
    ] as const)
      expect(
        (
          await request(path, {
            method,
            token: key.token,
            cookie: rootCookie,
            sameOrigin: true,
            json,
          })
        ).status,
      ).toBe(403);
  });
  it("requires same-origin browser changes and supports owner-scoped recovery after super-admin removal", async () => {
    const key = await keyFor();
    const origins: Record<string, string>[] = [
      {},
      { origin: "https://evil.example" },
      { origin, "sec-fetch-site": "cross-site" },
    ];
    for (const headers of origins)
      expect(
        (
          await request("/connections/policy", {
            method: "PUT",
            cookie: rootCookie,
            headers,
            json: { mode: "off", expectedGeneration: 1 },
          })
        ).status,
      ).toBe(403);
    await fixture.db
      .update(user)
      .set({ email: "former-root@example.com", role: "admin" })
      .where(eq(user.id, "root"));
    expect(
      (await request("/connections/keys", { cookie: rootCookie })).status,
    ).toBe(200);
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie: rootCookie,
          sameOrigin: true,
          json: keyInput(),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/connections/keys/${key.key.id}`, {
          method: "DELETE",
          cookie: rootCookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    const intent = crypto.randomUUID();
    expect(
      (
        await request(`/connections/receipts/${intent}/cancel`, {
          method: "POST",
          cookie: rootCookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await payload(
          await request(`/connections/receipts/${intent}`, {
            cookie: rootCookie,
          }),
        )
      ).data,
    ).toEqual({ state: "cancelled" });
  });
  it.each(["finite", "permanent"] as const)("switches modes by generation CAS and cannot revive an old %s credential with a client mode header", async (lifetime) => {
    const key = await keyFor([...AGENT_SCOPES], lifetime);
    expect(
      (await request("/connections/policy", { cookie: rootCookie })).status,
    ).toBe(200);
    const changed = await request("/connections/policy", {
      method: "PUT",
      cookie: rootCookie,
      sameOrigin: true,
      json: { mode: "skill", expectedGeneration: 1 },
    });
    expect(changed.status).toBe(200);
    expect((await payload(changed)).data).toEqual({
      mode: "skill",
      generation: 2,
    });
    expect(
      (
        await request("/capabilities", {
          token: key.token,
          headers: { "x-agent-mode": "skill" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await request("/connections/policy", {
          method: "PUT",
          cookie: rootCookie,
          sameOrigin: true,
          json: { mode: "api", expectedGeneration: 1 },
        })
      ).status,
    ).toBe(409);
    const skill = await keyFor();
    expect(
      (await request("/capabilities", { token: skill.token })).status,
    ).toBe(200);
    await auto.setMode("mcp", 2);
    const mcp = await keyFor();
    expect((await request("/capabilities", { token: mcp.token })).status).toBe(
      401,
    );
    await auto.setMode("api", 3);
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    expect(
      (await request("/capabilities", { token: skill.token })).status,
    ).toBe(401);
  });
  it("rate limits IP, account and key, plus an owner-wide write budget across credentials", async () => {
    const key = await keyFor();
    for (const id of [
      "agent-api:ip:192.0.2.1:posts:read",
      "agent-api:user:root:posts:read",
      `agent-api:key:${key.key.id}:posts:read`,
    ]) {
      limited = id;
      const response = await request("/posts", { token: key.token });
      expect(response.status).toBe(429);
      expect(response.headers.get("Retry-After")).toBe("2");
      expect(calls).toContain(id);
    }
    limited = "article-automation:owner:root:write";
    const another = await keyFor();
    for (const token of [key.token, another.token])
      expect(
        (
          await request("/posts", {
            method: "POST",
            token,
            json: { title: "budget" },
          })
        ).status,
      ).toBe(429);
    expect(await fixture.db.select().from(PostsTable)).toEqual([]);
  });
  it("does not log keys, request payloads or raw exceptions", async () => {
    const key = await keyFor();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await request("/posts", {
      token: key.token,
      headers: { "content-type": "application/json" },
      method: "POST",
      raw: "{broken-secret-payload",
    });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("broken-secret-payload");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("Agent Markdown and pairing compensation", () => {
  it("preserves literal newline/tab escapes and backslashes in code fences", async () => {
    const code = String.raw`literal \n and \t and C:\path\file`;
    const parsed = await postFields({
      contentMarkdown: `# Heading\n\n\`\`\`text\n${code}\n\`\`\`\n`,
    });
    expect(
      parsed.contentJson?.content?.find((node) => node.type === "codeBlock")
        ?.content?.[0]?.text,
    ).toBe(`${code}\n`);
  });
  it.each(["finite", "permanent"] as const)("browser-created %s pairings are bound and exchange only once without leaking a replay token", async (lifetime) => {
    await auto.setMode("skill", 0);
    const created = await request("/connections/pairings", {
      method: "POST",
      cookie: rootCookie,
      sameOrigin: true,
      json: lifetime === "permanent" ? { name: "Permanent pairing", requestId: crypto.randomUUID(), expiresIn: { unit: "permanent" } } : keyInput(),
    });
    expect(created.status).toBe(201);
    const pair = (
      await payload<{ pairing: { id: string; createdAt: number; expiresAt: number; lifetimeDays: number | null }; code: string }>(created)
    ).data;
    expect(pair.pairing.expiresAt).toBe(pair.pairing.createdAt + 600000);
    expect(pair.pairing.lifetimeDays).toBe(lifetime === "permanent" ? null : 30);
    const requestId = crypto.randomUUID();
    const exchanged = await request("/pairing/exchange", {
      method: "POST",
      json: { code: pair.code, requestId },
    });
    expect(exchanged.status).toBe(201);
    const issued = (
      await payload<{ token: string; key: { id: string; expiresAt: number | null } }>(exchanged)
    ).data;
    expect(issued.key.expiresAt === null).toBe(lifetime === "permanent");
    expect((await store.findKey(issued.key.id))?.expires_at).toBe(issued.key.expiresAt);
    expect((await request("/posts", { token: issued.token })).status).toBe(200);
    expect(await auto.binding("key", issued.key.id)).toEqual({
      mode: "skill",
      generation: 1,
    });
    const replay = await request("/pairing/exchange", {
      method: "POST",
      json: { code: pair.code, requestId },
    });
    expect(replay.status).toBe(409);
    expect(await replay.text()).not.toContain("afk_");
  });
  it("rejects a pairing issued before a mode switch without minting a key", async () => {
    const policy = await auto.setMode("skill", 0);
    const pair = await store.createPairing("root", keyInput());
    await auto.bind("pairing", pair.pairing.id, policy);
    await auto.setMode("api", policy.generation);
    expect(
      (
        await request("/pairing/exchange", {
          method: "POST",
          json: { code: pair.code, requestId: crypto.randomUUID() },
        })
      ).status,
    ).toBe(409);
    expect(await store.listKeys("root")).toHaveLength(0);
  });
  it("revokes an exchanged key if live super-admin eligibility changes after its batch commits", async () => {
    const policy = await auto.setMode("api", 0);
    const pair = await store.createPairing("root", keyInput());
    await auto.bind("pairing", pair.pairing.id, policy);
    const batch = env.DB.batch.bind(env.DB);
    env.DB = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        const result = await batch(statements);
        await fixture.db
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
  it("compensates an exchange when the mode changes after its batch commits", async () => {
    const policy = await auto.setMode("skill", 0);
    const pair = await store.createPairing("root", keyInput());
    await auto.bind("pairing", pair.pairing.id, policy);
    const batch = env.DB.batch.bind(env.DB);
    env.DB = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        const result = await batch(statements);
        await auto.setMode("api", policy.generation);
        return result;
      },
    } as unknown as D1Database;
    const response = await request("/pairing/exchange", {
      method: "POST",
      json: { code: pair.code, requestId: crypto.randomUUID() },
    });
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain("afk_");
    expect((await store.listKeys("root"))[0].revokedAt).not.toBeNull();
  });
});

describe("article automation provenance, save tokens and one-shot approvals", () => {
  it("reads all articles as super-admin but cannot mutate an existing article without approval", async () => {
    await actor("other");
    const key = await keyFor();
    const post = await ownPost(undefined, "other");
    expect(
      (await request(`/posts/${post.id}`, { token: key.token })).status,
    ).toBe(200);
    expect(
      (
        await payload<{ items: { id: number }[] }>(
          await request("/posts", { token: key.token }),
        )
      ).data.items.map((row) => row.id),
    ).toContain(post.id);
    expect(
      (await request(`/posts/${post.id}/revisions`, { token: key.token }))
        .status,
    ).toBe(200);
    for (const [path, method, json] of [
      [
        `/posts/${post.id}`,
        "PATCH",
        { saveToken: post.saveToken, data: { title: "ATTACK" } },
      ],
      [`/posts/${post.id}`, "DELETE", { saveToken: post.saveToken }],
      [
        `/posts/${post.id}/actions`,
        "POST",
        { saveToken: post.saveToken, action: "publish" },
      ],
      [
        `/posts/${post.id}/taxonomy`,
        "PUT",
        { saveToken: post.saveToken, categoryId: null },
      ],
      [`/posts/${post.id}/revisions`, "POST", { saveToken: post.saveToken }],
    ] as const) {
      const response = await request(path, { method, token: key.token, json });
      expect(response.status).toBe(403);
      expect((await payload(response)).error.code).toBe("APPROVAL_REQUIRED");
    }
    expect((await fixture.db.select().from(PostsTable))[0].title).toBe(
      "Draft title",
    );
  });
  it("requires save tokens before services and rejects stale versions for writes/actions/restores", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    for (const [path, method, json] of [
      [`/posts/${post.id}`, "PATCH", { data: { title: "next" } }],
      [`/posts/${post.id}`, "DELETE", {}],
      [`/posts/${post.id}/actions`, "POST", { action: "sync" }],
      [`/posts/${post.id}/taxonomy`, "PUT", { categoryId: null }],
      [`/posts/${post.id}/revisions/1/restore`, "POST", {}],
      [`/posts/${post.id}/revisions`, "POST", {}],
      [`/posts/${post.id}/revisions/1`, "DELETE", {}],
    ] as const)
      expect(
        (await request(path, { method, token: key.token, json })).status,
      ).toBe(400);
    for (const [path, method, json] of [
      [
        `/posts/${post.id}`,
        "PATCH",
        { saveToken: "stale", data: { title: "next" } },
      ],
      [`/posts/${post.id}`, "DELETE", { saveToken: "stale" }],
      [
        `/posts/${post.id}/actions`,
        "POST",
        { saveToken: "stale", action: "sync" },
      ],
      [
        `/posts/${post.id}/taxonomy`,
        "PUT",
        { saveToken: "stale", categoryId: null },
      ],
      [`/posts/${post.id}/revisions/1/restore`, "POST", { saveToken: "stale" }],
    ] as const)
      expect(
        (await request(path, { method, token: key.token, json })).status,
      ).toBe(409);
    expect((await fixture.db.select().from(PostsTable))[0].saveToken).toBe(
      post.saveToken,
    );
  });
  it("allows only its own recorded draft, rotates tokens and rejects stale no-op saves", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    const saved = await request(`/posts/${post.id}`, {
      method: "PATCH",
      token: key.token,
      json: { saveToken: post.saveToken, data: { title: "Saved draft" } },
    });
    expect(saved.status).toBe(200);
    const data = (await payload(saved)).data;
    expect(data).toMatchObject({ title: "Saved draft", status: "draft" });
    expect(data.saveToken).not.toBe(post.saveToken);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: post.saveToken, data: { title: "Saved draft" } },
        })
      ).status,
    ).toBe(409);
    const another = await keyFor();
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: another.token,
          json: { saveToken: data.saveToken, data: { title: "other key" } },
        })
      ).status,
    ).toBe(403);
    for (const field of [
      "passwordHash",
      "passwordCipher",
      "publicContentJson",
      "publicSnapshotJson",
      "publicationGeneration",
    ])
      expect(data).not.toHaveProperty(field);
  });
  it("records newly created drafts and rejects direct publication in the create/patch fields", async () => {
    const key = await keyFor();
    expect(
      (
        await request("/posts", {
          method: "POST",
          token: key.token,
          json: { title: "bad", status: "published" },
        })
      ).status,
    ).toBe(400);
    const created = await request("/posts", {
      method: "POST",
      token: key.token,
      json: { title: "Created by agent", contentMarkdown: "A safe draft" },
    });
    expect(created.status).toBe(201);
    const post = (
      await payload<{ id: number; saveToken: string; status: string }>(created)
    ).data;
    expect(post.status).toBe("draft");
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: post.saveToken, data: { title: "next" } },
        })
      ).status,
    ).toBe(200);
  });
  it("validates approval revision/action shape and forbids wildcard or batch grants", async () => {
    const key = await keyFor();
    const post = await ownPost();
    for (const extra of [
      { action: "restore" },
      { action: "revision-delete" },
      { action: "update", revisionId: 1 },
      { action: "update", postIds: [post.id] },
      { action: "update", approvalId: crypto.randomUUID() },
    ]) {
      const response = await request("/connections/approvals", {
        method: "POST",
        cookie: rootCookie,
        sameOrigin: true,
        json: {
          keyId: key.key.id,
          postId: post.id,
          saveToken: post.saveToken,
          ...extra,
        },
      });
      expect(response.status).toBe(400);
    }
  });
  it("binds restore and revision deletion approvals to one exact revision", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    const backup = await request(`/posts/${post.id}/revisions`, {
      method: "POST",
      token: key.token,
      json: { saveToken: post.saveToken },
    });
    expect(backup.status).toBe(201);
    const revision = (await payload<{ id: number; saveToken: string }>(backup))
      .data;
    const secondBackup = await request(`/posts/${post.id}/revisions`, {
      method: "POST",
      token: key.token,
      json: { saveToken: revision.saveToken },
    });
    expect(secondBackup.status).toBe(201);
    const second = (
      await payload<{ id: number; saveToken: string }>(secondBackup)
    ).data;
    expect(
      (
        await request(`/posts/${post.id}/revisions/${revision.id}/restore`, {
          method: "POST",
          token: key.token,
          json: { saveToken: second.saveToken },
        })
      ).status,
    ).toBe(403);
    const approvalId = await approve(
      key.key.id,
      post.id,
      second.saveToken,
      "restore",
      revision.id,
    );
    expect(
      (
        await request(`/posts/${post.id}/revisions/${second.id}/restore`, {
          method: "POST",
          token: key.token,
          json: { saveToken: second.saveToken, approvalId },
        })
      ).status,
    ).toBe(403);
    const restored = await request(
      `/posts/${post.id}/revisions/${revision.id}/restore`,
      {
        method: "POST",
        token: key.token,
        json: { saveToken: second.saveToken, approvalId },
      },
    );
    expect(restored.status).toBe(200);
    const current = (await payload<{ saveToken: string }>(restored)).data;
    expect(
      (
        await request(`/posts/${post.id}/revisions/${revision.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: current.saveToken },
        })
      ).status,
    ).toBe(403);
    const deleteApproval = await approve(
      key.key.id,
      post.id,
      current.saveToken,
      "revision-delete",
      revision.id,
    );
    expect(
      (
        await request(`/posts/${post.id}/revisions/${revision.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: current.saveToken, approvalId: deleteApproval },
        })
      ).status,
    ).toBe(200);
  });
  it("browser inspection and approval authorizes one exact action, article, credential and version", async () => {
    const key = await keyFor();
    const other = await keyFor();
    const post = await ownPost();
    const second = await ownPost();
    const inspected = await request(`/connections/posts/${post.id}`, {
      cookie: rootCookie,
    });
    expect(inspected.status).toBe(200);
    expect((await payload(inspected)).data.saveToken).toBe(post.saveToken);
    const approvalId = await approve(
      key.key.id,
      post.id,
      post.saveToken,
      "update",
    );
    for (const [id, token, method, data] of [
      [post.id, other.token, "PATCH", { data: { title: "wrong key" } }],
      [second.id, key.token, "PATCH", { data: { title: "wrong article" } }],
      [post.id, key.token, "DELETE", {}],
    ] as const)
      expect(
        (
          await request(`/posts/${id}`, {
            method,
            token,
            json: { saveToken: post.saveToken, approvalId, ...data },
          })
        ).status,
      ).toBe(403);
    const saved = await request(`/posts/${post.id}`, {
      method: "PATCH",
      token: key.token,
      json: {
        saveToken: post.saveToken,
        approvalId,
        data: { title: "Approved edit" },
      },
    });
    expect(saved.status).toBe(200);
    const nextToken = (await payload<{ saveToken: string }>(saved)).data
      .saveToken;
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: nextToken, approvalId, data: { title: "replay" } },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fixture.db
          .select()
          .from(PostsTable)
          .where(eq(PostsTable.id, post.id))
      )[0].title,
    ).toBe("Approved edit");
  });
  it("consumes one approval under concurrent historical writes and refuses a stale approval version", async () => {
    const key = await keyFor();
    const post = await ownPost();
    const approvalId = await approve(
      key.key.id,
      post.id,
      post.saveToken,
      "update",
    );
    const outcomes = await Promise.all(
      ["first", "second"].map((title) =>
        request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: { saveToken: post.saveToken, approvalId, data: { title } },
        }),
      ),
    );
    expect(outcomes.filter((response) => response.status === 200)).toHaveLength(
      1,
    );
    expect(
      outcomes.filter((response) => [403, 409].includes(response.status)),
    ).toHaveLength(1);
    const current = (
      await payload<{ saveToken: string }>(
        await request(`/posts/${post.id}`, { token: key.token }),
      )
    ).data;
    const staleApproval = await approve(
      key.key.id,
      post.id,
      current.saveToken,
      "update",
    );
    await fixture.db
      .update(PostsTable)
      .set({ saveToken: "browser-wrote" })
      .where(eq(PostsTable.id, post.id));
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            saveToken: current.saveToken,
            approvalId: staleApproval,
            data: { title: "stale approval" },
          },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            saveToken: "browser-wrote",
            approvalId: staleApproval,
            data: { title: "wrong version" },
          },
        })
      ).status,
    ).toBe(403);
  });
  it("requires approval even to delete its own draft and does not allow bulk IDs", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: post.saveToken },
        })
      ).status,
    ).toBe(403);
    const approvalId = await approve(
      key.key.id,
      post.id,
      post.saveToken,
      "delete",
    );
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: post.saveToken, approvalId, ids: [post.id] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: post.saveToken, approvalId },
        })
      ).status,
    ).toBe(200);
    expect(await fixture.db.select().from(PostsTable)).toEqual([]);
  });
  it("requires browser approval after publication seals the agent draft", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    const published = await request(`/posts/${post.id}/actions`, {
      method: "POST",
      token: key.token,
      json: { saveToken: post.saveToken, action: "publish" },
    });
    expect(published.status).toBe(200);
    const current = (await payload<{ saveToken: string }>(published)).data;
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            saveToken: current.saveToken,
            data: { title: "silent replacement" },
          },
        })
      ).status,
    ).toBe(403);
  });
  it("rejects expired/revoked approvals and invalidates grants and provenance on mode changes", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    const approvalId = await approve(
      key.key.id,
      post.id,
      post.saveToken,
      "update",
    );
    const expiredAt = Date.now() - 1;
    await env.DB.prepare(
      "UPDATE agent_article_approvals SET created_at=?, expires_at=? WHERE id=?",
    )
      .bind(expiredAt - 600000, expiredAt, approvalId)
      .run();
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            saveToken: post.saveToken,
            approvalId,
            data: { title: "expired" },
          },
        })
      ).status,
    ).toBe(403);
    const revoked = await approve(
      key.key.id,
      post.id,
      post.saveToken,
      "update",
    );
    expect(
      (
        await request(`/connections/approvals/${revoked}`, {
          method: "DELETE",
          cookie: rootCookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            saveToken: post.saveToken,
            approvalId: revoked,
            data: { title: "revoked" },
          },
        })
      ).status,
    ).toBe(403);
    const grant = await approve(key.key.id, post.id, post.saveToken, "update");
    await auto.setMode("skill", 1);
    const newKey = await keyFor();
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: newKey.token,
          json: {
            saveToken: post.saveToken,
            approvalId: grant,
            data: { title: "old grant" },
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/posts/${post.id}`, {
          method: "PATCH",
          token: newKey.token,
          json: {
            saveToken: post.saveToken,
            data: { title: "old provenance" },
          },
        })
      ).status,
    ).toBe(403);
  });
  it("removes moments/comments/analytics/global taxonomy and media-library routes without mutating existing data", async () => {
    const key = await keyFor();
    const moment = (
      await fixture.db
        .insert(MomentsTable)
        .values({
          authorUserId: "root",
          content: { type: "doc", content: [] },
          images: [],
          saveToken: "moment-token",
        })
        .returning()
    )[0];
    for (const [path, method] of [
      ["/moments", "GET"],
      ["/moments", "POST"],
      [`/moments/${moment.id}`, "GET"],
      [`/moments/${moment.id}`, "PATCH"],
      [`/moments/${moment.id}`, "DELETE"],
      ["/comments", "GET"],
      ["/analytics", "GET"],
      ["/media", "GET"],
      ["/media", "POST"],
      ["/media/1", "DELETE"],
      ["/taxonomy/tags", "POST"],
      ["/taxonomy/tags/1", "DELETE"],
      ["/taxonomy/categories", "POST"],
    ] as const)
      expect(
        (
          await request(path, {
            method,
            token: key.token,
            json: method === "GET" ? undefined : {},
          })
        ).status,
      ).toBe(404);
    expect((await fixture.db.select().from(MomentsTable))[0].saveToken).toBe(
      "moment-token",
    );
  });
  it("validates article multipart unknown fields, malformed bodies and image types before upload", async () => {
    const key = await keyFor();
    const post = await ownPost(key.identity);
    const path = `/posts/${post.id}/media`;
    expect(
      (await request(path, { method: "POST", token: key.token, json: {} }))
        .status,
    ).toBe(415);
    expect(
      (
        await request(path, {
          method: "POST",
          token: key.token,
          headers: { "content-type": "multipart/form-data; boundary=broken" },
          raw: "broken",
        })
      ).status,
    ).toBe(400);
    const form = new FormData();
    form.set("saveToken", post.saveToken);
    form.set("image", new File(["x"], "x.txt", { type: "text/plain" }));
    expect(
      (await request(path, { method: "POST", token: key.token, raw: form }))
        .status,
    ).toBe(415);
    form.set("secret", "extra");
    expect(
      (await request(path, { method: "POST", token: key.token, raw: form }))
        .status,
    ).toBe(400);
  });
});

import { makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
let pending: Promise<unknown>[];
let limited: string | null;
let calls: string[];
const origin = "http://localhost:3000";
const secret = "agent-route-local-test-secret-with-at-least-32-chars";
let ctx: ExecutionContext;
beforeEach(() => {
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
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  store = new AgentConnectionStore(env.DB, env.ADMIN_EMAIL);
  vi.stubGlobal("caches", {
    default: {
      match: async () => undefined,
      put: async () => {},
      delete: async () => true,
    },
  });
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
async function keyFor(id: string, scopes: AgentScope[] = [...AGENT_SCOPES]) {
  return store.mint(
    id,
    KeyInputSchema.parse({
      name: "route test",
      scopes,
      requestId: crypto.randomUUID(),
    }),
  );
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
  response.json() as Promise<{ ok: boolean; data: T }>;
async function ownPost(owner = "editor") {
  return (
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
}

describe("real Agent HTTP authentication and capability boundaries", () => {
  it("anonymous discovery works while authenticated operations require current authentication, with no-store errors", async () => {
    expect((await request("/spec")).status).toBe(200);
    const denied = await request("/capabilities");
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toContain("no-store");
    expect(denied.headers.get("cloudflare-cdn-cache-control")).toContain(
      "no-store",
    );
    expect((await request("/missing")).status).toBe(404);
  });
  it("unknown, malformed, expired or revoked keys are unauthorized even with a super-admin cookie", async () => {
    const root = await actor("root", null, env.ADMIN_EMAIL);
    await actor("editor");
    const key = await keyFor("editor");
    for (const token of [
      "invalid",
      key.token.slice(0, -1) + (key.token.endsWith("a") ? "b" : "a"),
    ])
      expect(
        (await request("/capabilities", { token, cookie: root })).status,
      ).toBe(401);
    await store.revoke("editor", key.key.id);
    expect(
      (await request("/capabilities", { token: key.token, cookie: root }))
        .status,
    ).toBe(401);
    const expired = await keyFor("editor");
    await env.DB.prepare(
      "UPDATE agent_api_keys SET created_at=?, expires_at=? WHERE id=?",
    )
      .bind(Date.now() - 86400000, Date.now() - 1, expired.key.id)
      .run();
    expect(
      (await request("/capabilities", { token: expired.token, cookie: root }))
        .status,
    ).toBe(401);
  });
  it("a read-only key cannot borrow write scope from a valid super-admin cookie", async () => {
    const root = await actor("root", null, env.ADMIN_EMAIL);
    await actor("editor");
    const key = await keyFor("editor", ["posts:read"]);
    const response = await request("/posts", {
      method: "POST",
      token: key.token,
      cookie: root,
      json: { title: "ATTACK" },
    });
    expect(response.status).toBe(403);
    expect(await fixture.db.select().from(PostsTable)).toEqual([]);
    expect(
      (
        await payload(
          await request("/capabilities", { token: key.token, cookie: root }),
        )
      ).data.ownership,
    ).toBe("own");
  });
  it("rechecks demotion and permanent ban immediately on each key request", async () => {
    await actor("editor");
    const key = await keyFor("editor");
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      200,
    );
    await fixture.db
      .update(user)
      .set({ role: null })
      .where(eq(user.id, "editor"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    await fixture.db
      .update(user)
      .set({ role: "admin", banned: true, banExpires: null })
      .where(eq(user.id, "editor"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      401,
    );
    await fixture.db
      .update(user)
      .set({ banExpires: new Date(Date.now() - 60000) })
      .where(eq(user.id, "editor"));
    expect((await request("/capabilities", { token: key.token })).status).toBe(
      200,
    );
  });
  it("reports taxonomy assignment unavailable without both required scopes", async () => {
    await actor("editor");
    const key = await keyFor("editor", ["taxonomy:write"]);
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
      capabilities.operations.find((row) => row.operationId === "createTag")
        ?.available,
    ).toBe(false);
    expect(capabilities).toMatchObject({
      globalConfig: false,
      users: false,
      categoryMutations: false,
      mintKeys: false,
      createPairing: false,
    });
  });
  it("forbids key management with any bearer header even when its cookie is valid", async () => {
    const cookie = await actor("editor");
    const key = await keyFor("editor");
    for (const [path, method] of [
      ["/connections/keys", "GET"],
      ["/connections/keys", "POST"],
      ["/connections/pairings", "POST"],
      ["/pairing/exchange", "POST"],
    ])
      expect(
        (
          await request(path, {
            method,
            token: key.token,
            cookie,
            sameOrigin: true,
            json: method === "POST" ? {} : undefined,
          })
        ).status,
      ).toBe(403);
  });
  it("requires a same-origin browser mutation and permits demoted owner list/revoke/cancel only", async () => {
    const cookie = await actor("editor");
    const key = await keyFor("editor");
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie,
          json: { name: "new", requestId: crypto.randomUUID() },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie,
          headers: { origin: "https://evil.example" },
          json: {},
        })
      ).status,
    ).toBe(403);
    await fixture.db
      .update(user)
      .set({ role: null })
      .where(eq(user.id, "editor"));
    expect((await request("/connections/keys", { cookie })).status).toBe(200);
    expect(
      (
        await request("/connections/keys", {
          method: "POST",
          cookie,
          sameOrigin: true,
          json: { name: "new", requestId: crypto.randomUUID() },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/connections/keys/${key.key.id}`, {
          method: "DELETE",
          cookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    const intent = crypto.randomUUID();
    expect(
      (
        await request(`/connections/receipts/${intent}/cancel`, {
          method: "POST",
          cookie,
          sameOrigin: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await payload(
          await request(`/connections/receipts/${intent}`, { cookie }),
        )
      ).data,
    ).toEqual({ state: "cancelled" });
  });
  it("rate limits by IP, account and key and returns Retry-After seconds", async () => {
    await actor("editor");
    const key = await keyFor("editor", ["posts:read"]);
    for (const id of [
      `agent-api:ip:192.0.2.1:posts:read`,
      "agent-api:user:editor:posts:read",
      `agent-api:key:${key.key.id}:posts:read`,
    ]) {
      limited = id;
      const response = await request("/posts", { token: key.token });
      expect(response.status).toBe(429);
      expect(response.headers.get("Retry-After")).toBe("2");
      expect(calls).toContain(id);
    }
  });
  it("does not log keys, request payloads or raw database exceptions", async () => {
    await actor("editor");
    const key = await keyFor("editor");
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

describe("Agent Markdown and exchange compensation", () => {
  it("preserves literal newline/tab escapes, backslashes and actual newlines in code fences", async () => {
    const code = String.raw`literal \n and \t and C:\path\file`;
    const parsed = await postFields({
      contentMarkdown: `# Heading\n\n\`\`\`text\n${code}\n\`\`\`\n`,
    });
    expect(
      parsed.contentJson?.content?.find((node) => node.type === "codeBlock")
        ?.content?.[0]?.text,
    ).toBe(`${code}\n`);
  });
  it("revokes the exchanged key when a live actor check observes a post-commit demotion", async () => {
    await actor("editor");
    const pair = await store.createPairing(
      "editor",
      KeyInputSchema.parse({
        name: "exchange race",
        requestId: crypto.randomUUID(),
      }),
    );
    const batch = env.DB.batch.bind(env.DB);
    env.DB = {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        const result = await batch(statements);
        await fixture.db
          .update(user)
          .set({ role: null })
          .where(eq(user.id, "editor"));
        return result;
      },
    } as unknown as D1Database;
    const result = await request("/pairing/exchange", {
      method: "POST",
      json: { code: pair.code, requestId: crypto.randomUUID() },
    });
    expect(result.status).toBe(409);
    expect(await result.text()).not.toContain("afk_");
    const keys = await store.listKeys("editor");
    expect(keys).toHaveLength(1);
    expect(keys[0].revokedAt).not.toBeNull();
    expect((await store.getPairing("editor", pair.pairing.id))?.state).toBe(
      "failed",
    );
  });
});

describe("Agent content owners and mandatory save tokens", () => {
  it("enforces Post owner scope for reads, list, writes, actions, revisions and taxonomy", async () => {
    await actor("editor");
    await actor("other");
    const key = await keyFor("editor");
    const post = await ownPost("other");
    expect(
      (await payload(await request("/posts", { token: key.token }))).data.items,
    ).toEqual([]);
    for (const [path, method, json] of [
      [`/posts/${post.id}`, "GET", undefined],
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
      [`/posts/${post.id}/revisions`, "GET", undefined],
      [
        `/posts/${post.id}/taxonomy`,
        "PUT",
        { saveToken: post.saveToken, categoryId: null },
      ],
    ] as const)
      expect([403, 404]).toContain(
        (await request(path, { method, token: key.token, json })).status,
      );
    expect((await fixture.db.select().from(PostsTable))[0].title).toBe(
      "Draft title",
    );
  });
  it("requires tokens before entering content services and rejects stale tokens for writes/actions/restores", async () => {
    await actor("editor");
    const key = await keyFor("editor");
    const post = await ownPost();
    for (const [path, method, json] of [
      [`/posts/${post.id}`, "PATCH", { data: { title: "next" } }],
      [`/posts/${post.id}`, "DELETE", {}],
      [`/posts/${post.id}/actions`, "POST", { action: "sync" }],
      [`/posts/${post.id}/taxonomy`, "PUT", { categoryId: null }],
      [`/posts/${post.id}/revisions/1/restore`, "POST", {}],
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
    ] as const)
      expect(
        (await request(path, { method, token: key.token, json })).status,
      ).toBe(409);
    expect((await fixture.db.select().from(PostsTable))[0].saveToken).toBe(
      post.saveToken,
    );
  });
  it("safe saves rotate tokens, leave publication separate, and reject a stale no-op", async () => {
    await actor("editor");
    const key = await keyFor("editor");
    const post = await ownPost();
    const saved = await request(`/posts/${post.id}`, {
      method: "PATCH",
      token: key.token,
      json: { saveToken: post.saveToken, data: { title: "Saved draft" } },
    });
    expect(saved.status).toBe(200);
    const data = (await payload(saved)).data;
    expect(data.title).toBe("Saved draft");
    expect(data.status).toBe("draft");
    expect(data.saveToken).not.toBe(post.saveToken);
    const stale = await request(`/posts/${post.id}`, {
      method: "PATCH",
      token: key.token,
      json: { saveToken: post.saveToken, data: { title: "Saved draft" } },
    });
    expect(stale.status).toBe(409);
    for (const field of [
      "passwordHash",
      "passwordCipher",
      "authorId",
      "contentJson",
      "publicContentJson",
      "publicSnapshotJson",
      "publicationGeneration",
    ])
      expect(data).not.toHaveProperty(field);
  });
  it("checks Moment ownership, rejects unsafe images and requires current saveToken", async () => {
    await actor("editor");
    await actor("other");
    const key = await keyFor("editor");
    const moment = (
      await fixture.db
        .insert(MomentsTable)
        .values({
          authorUserId: "other",
          content: { type: "doc", content: [] },
          images: [],
          saveToken: "moment-token",
        })
        .returning()
    )[0];
    expect(
      (await request(`/moments/${moment.id}`, { token: key.token })).status,
    ).toBe(404);
    expect(
      (
        await request(`/moments/${moment.id}`, {
          method: "PATCH",
          token: key.token,
          json: {
            contentMarkdown: "ATTACK",
            images: [],
            saveToken: moment.saveToken,
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/moments/${moment.id}`, {
          method: "DELETE",
          token: key.token,
          json: {},
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request("/moments", {
          method: "POST",
          token: key.token,
          json: { contentMarkdown: "image", images: ["javascript:alert(1)"] },
        })
      ).status,
    ).toBe(400);
    await fixture.db
      .update(MomentsTable)
      .set({ authorUserId: "editor" })
      .where(eq(MomentsTable.id, moment.id));
    expect(
      (
        await request(`/moments/${moment.id}`, {
          method: "DELETE",
          token: key.token,
          json: { saveToken: "stale" },
        })
      ).status,
    ).toBe(409);
  });
  it("validates multipart unknown fields, malformed bodies and file types before upload", async () => {
    await actor("editor");
    const key = await keyFor("editor");
    expect(
      (await request("/media", { method: "POST", token: key.token, json: {} }))
        .status,
    ).toBe(415);
    expect(
      (
        await request("/media", {
          method: "POST",
          token: key.token,
          headers: { "content-type": "multipart/form-data; boundary=broken" },
          raw: "broken",
        })
      ).status,
    ).toBe(400);
    const form = new FormData();
    form.set("image", new File(["x"], "x.txt", { type: "text/plain" }));
    expect(
      (await request("/media", { method: "POST", token: key.token, raw: form }))
        .status,
    ).toBe(415);
    form.set("secret", "extra");
    expect(
      (await request("/media", { method: "POST", token: key.token, raw: form }))
        .status,
    ).toBe(400);
  });
});

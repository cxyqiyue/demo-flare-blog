import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { makeSignature } from "better-auth/crypto";
import { betterAuth } from "better-auth/minimal";
import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthConfig } from "@/lib/auth/auth.config";
import * as authSchema from "@/lib/db/schema/auth.table";

vi.mock("@tanstack/react-start/server-entry", () => ({
  default: { fetch: () => new Response("Not Found", { status: 404 }) },
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(async () => ({
    imageHosting: { activeProvider: "s3" },
  })),
  getSiteConfig: vi.fn(async () => ({})),
}));

import { admin } from "better-auth/plugins";
import { setUserBan, setUserRole } from "@/features/users/data/users.data";
import { getAuth } from "@/lib/auth/auth.server";
import { getActiveSession } from "@/lib/auth/session";
import { PostsTable, session, user } from "@/lib/db/schema";
import { app } from "./routes";

let fixture: ReturnType<typeof createNodeD1>;
let env: Env;
const executionCtx = {
  waitUntil: vi.fn(),
  passThroughOnException: vi.fn(),
} as unknown as ExecutionContext;
const secret = "security-boundaries-secret-with-more-than-32-characters";
const archives = new Map<string, string>();
beforeEach(() => {
  fixture = createNodeD1();
  archives.clear();
  env = {
    DB: fixture.binding,
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: "http://localhost:3000",
    ADMIN_EMAIL: "root@example.com",
    DOMAIN: "example.com",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
    ENVIRONMENT: "test",
    RATE_LIMITER: {
      idFromName: (id: string) => id,
      get: () => ({ checkLimit: async () => ({ allowed: true }) }),
    },
    KV: { get: async () => null },
    R2: {
      get: vi.fn(async (key: string) =>
        archives.has(key)
          ? {
              body: archives.get(key),
              httpMetadata: { contentType: "application/zip" },
              httpEtag: "test",
              writeHttpMetadata: (headers: Headers) =>
                headers.set("content-type", "application/zip"),
            }
          : null,
      ),
    },
  } as unknown as Env;
  vi.stubGlobal("caches", {
    default: { match: async () => undefined, put: async () => {} },
  });
});
afterEach(() => {
  fixture.close();
  vi.unstubAllGlobals();
});

async function cookieFor(
  id: string,
  role: string | null = null,
  email = `${id}@example.com`,
) {
  await fixture.db
    .insert(user)
    .values({ id, role, email, name: id, emailVerified: true });
  const token = `session-${id}`;
  await fixture.db.insert(session).values({
    id: token,
    token,
    userId: id,
    expiresAt: new Date(Date.now() + 60 * 60_000),
    updatedAt: new Date(),
  });
  return `better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`;
}
async function request(
  path: string,
  cookie = "",
  method = "GET",
  body?: BodyInit,
) {
  return app.request(
    new Request(`http://localhost:3000${path}`, {
      method,
      body,
      headers: cookie ? { cookie } : undefined,
    }),
    undefined,
    env,
    executionCtx,
  );
}

describe("real Hono security entry points", () => {
  it("removes every Better Auth native admin endpoint for anonymous, user, admin and super admin", async () => {
    const cookies = [
      "",
      await cookieFor("reader"),
      await cookieFor("editor", "admin"),
      await cookieFor("root", "admin", env.ADMIN_EMAIL),
    ];
    const endpoints = Object.values(admin().endpoints);
    expect(endpoints.length).toBeGreaterThan(10);
    for (const cookie of cookies) {
      for (const endpoint of endpoints) {
        const method = endpoint.options.method;
        const methods = Array.isArray(method) ? method : [method ?? "POST"];
        for (const verb of methods) {
          const response = await request(
            `/api/auth${endpoint.path}`,
            cookie,
            verb,
            verb === "POST" ? "{}" : undefined,
          );
          expect(response.status, `${verb} ${endpoint.path}`).toBe(404);
        }
      }
    }
  });

  it("requires super admin on article upload while allowing signed-in comment upload", async () => {
    const reader = await cookieFor("reader");
    const editor = await cookieFor("editor", "admin");
    const root = await cookieFor("root", null, env.ADMIN_EMAIL);
    expect(
      (await request("/api/image-hosting/upload", "", "POST")).status,
    ).toBe(401);
    for (const cookie of [reader, editor]) {
      expect(
        (await request("/api/image-hosting/upload", cookie, "POST")).status,
      ).toBe(403);
    }
    const form = new FormData();
    form.set(
      "image",
      new File(["image bytes"], "test.png", { type: "image/png" }),
    );
    expect(
      (await request("/api/image-hosting/upload", root, "POST", form)).status,
    ).toBe(200);
    // Missing file reaches the comment service validation; role checks have passed.
    expect(
      (
        await request(
          "/api/image-hosting/upload/comment",
          reader,
          "POST",
          new FormData(),
        )
      ).status,
    ).toBe(400);
  });

  it("rejects known private ZIP keys through every public media alias and preserves the authenticated download", async () => {
    const task = "00000000-0000-4000-8000-000000000001";
    archives.set(`exports/${task}.zip`, "PRIVATE_DRAFT_ZIP");
    archives.set(`imports/${task}.zip`, "PRIVATE_IMPORT_ZIP");
    const root = await cookieFor("root", null, env.ADMIN_EMAIL);
    const editor = await cookieFor("editor", "admin");
    for (const prefix of ["exports", "imports"]) {
      for (const url of [
        `/images/${prefix}/${task}.zip?original=true`,
        `/images/${prefix}%2F${task}.zip?width=400`,
        `/media/file/r2/${prefix}/${task}.zip`,
        `/media/file/r2-native/${prefix}%2F${task}.zip`,
      ]) {
        for (const cookie of ["", editor, root]) {
          for (const method of ["GET", "HEAD"]) {
            const response = await request(url, cookie, method);
            expect(response.status, `${method} ${url}`).toBe(404);
            expect(await response.text()).not.toContain("PRIVATE_");
          }
        }
      }
    }
    expect((await request(`/api/admin/export/download/${task}`)).status).toBe(
      401,
    );
    expect(
      (await request(`/api/admin/export/download/${task}`, editor)).status,
    ).toBe(403);
    const allowed = await request(`/api/admin/export/download/${task}`, root);
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toBe("PRIVATE_DRAFT_ZIP");
  });

  it("applies role changes and permanent bans immediately and removes all sessions", async () => {
    const cookie = await cookieFor("editor", "admin");
    const auth = getAuth({ db: fixture.db, env });
    const headers = new Headers({ cookie });
    expect((await getActiveSession(auth, headers))?.user.role).toBe("admin");
    await setUserRole(fixture.db, "editor", null);
    expect((await getActiveSession(auth, headers))?.user.role).toBeNull();
    await fixture.db
      .update(user)
      .set({ banExpires: new Date(Date.now() - 60_000) })
      .where(eq(user.id, "editor"));
    await setUserBan(fixture.db, "editor", true, "permanent ban");
    expect(await getActiveSession(auth, headers)).toBeNull();
    const banned = await fixture.db.query.user.findFirst({
      where: eq(user.id, "editor"),
    });
    expect(banned).toMatchObject({ banned: true, banExpires: null });
    expect(await fixture.db.select().from(session)).toEqual([]);
    expect(
      (await request("/api/image-hosting/upload/comment", cookie, "POST"))
        .status,
    ).toBe(401);
  });

  it("does not accept cached session cookies for private Post reads after revocation", async () => {
    const cookie = await cookieFor("owner", "admin");
    await fixture.db.insert(PostsTable).values({
      title: "Private",
      slug: "private-test",
      authorId: "owner",
      visibility: "private",
      status: "published",
      publishedAt: new Date("2020-01-01"),
      contentJson: { type: "doc" },
      publicContentJson: { type: "doc" },
    });
    const options = createAuthConfig();
    const legacyAuth = betterAuth({
      ...options,
      session: {
        ...options.session,
        cookieCache: { enabled: true, maxAge: 300 },
      },
      database: drizzleAdapter(fixture.db, {
        provider: "sqlite",
        schema: authSchema,
      }),
      secret,
      baseURL: env.BETTER_AUTH_URL,
    });
    const response = await legacyAuth.handler(
      new Request("http://localhost:3000/api/auth/get-session", {
        headers: { cookie },
      }),
    );
    expect(response.status).toBe(200);
    const cached = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    expect(cached).toContain("session_data");
    const staleCookie = `${cookie}; ${cached}`;
    await fixture.db.delete(session).where(eq(session.userId, "owner"));
    expect(
      await getActiveSession(
        getAuth({ db: fixture.db, env }),
        new Headers({ cookie: staleCookie }),
      ),
    ).toBeNull();
    const denied = await request("/api/post/private-test", staleCookie);
    expect(denied.status).toBe(200);
    expect(await denied.json()).toMatchObject({
      gate: "private",
      contentJson: null,
      title: "",
      summary: "",
    });
    const nativeWrite = await app.request(
      new Request("http://localhost:3000/api/auth/update-user", {
        method: "POST",
        headers: {
          cookie: staleCookie,
          "content-type": "application/json",
          origin: env.BETTER_AUTH_URL,
        },
        body: JSON.stringify({ name: "REVOKED_WRITE" }),
      }),
      undefined,
      env,
      executionCtx,
    );
    expect(nativeWrite.status).toBe(401);
    expect(
      (await fixture.db.query.user.findFirst({ where: eq(user.id, "owner") }))
        ?.name,
    ).toBe("owner");
  });
});

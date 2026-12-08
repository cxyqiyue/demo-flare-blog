import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "@/features/config/config.schema";
import { PostsTable, user } from "@/lib/db/schema";
import { ok } from "@/lib/errors";

const state = vi.hoisted(() => ({
  config: undefined as SystemConfig | undefined,
  session: null as { user: { id: string; email: string; role: string } } | null,
  resolve: vi.fn(),
}));
vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: () => new Response("Not Found", { status: 404 }) } }));
vi.mock("@/lib/auth/auth.server", () => ({ getAuth: () => ({ api: { getSession: vi.fn(async () => state.session) } }) }));
vi.mock("@/features/config/service/config.service", () => ({ getSystemConfig: vi.fn(async () => state.config), getSiteConfig: vi.fn(async () => ({})) }));
vi.mock("@/features/media/service/link-access.service", async (original) => ({
  ...await original<typeof import("@/features/media/service/link-access.service")>(),
  resolveProxiedMedia: state.resolve,
}));
import { app } from "./routes";

let fixture: ReturnType<typeof createNodeD1>;
let env: Env;
let postId: number;
const path = "/media/file/s3/clip.mp4";
const modified = "Fri, 02 Jan 2026 03:04:05 GMT";
const image = { type: "doc", content: [{ type: "image", attrs: { src: path } }] };
const executionCtx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;
function headers(extra: Record<string, string> = {}) {
  return { "content-type": "video/mp4", "content-length": "10", "etag": '"v1"',
    "last-modified": modified, "accept-ranges": "bytes", ...extra };
}
function request(init: RequestInit = {}, url = path) {
  return app.request(new Request(`https://site.test${url}`, init), undefined, env, executionCtx);
}
function noStore(response: Response) {
  for (const name of ["cache-control", "cdn-cache-control", "cloudflare-cdn-cache-control"]) {
    expect(response.headers.get(name)).toContain("private");
    expect(response.headers.get(name)).toContain("no-store");
  }
}
beforeEach(async () => {
  fixture = createNodeD1(); state.config = undefined; state.session = null;
  env = { DB: fixture.binding, DOMAIN: "site.test", BETTER_AUTH_URL: "https://site.test",
    BETTER_AUTH_SECRET: "media-proxy-secret-longer-than-thirty-two-characters", ADMIN_EMAIL: "root@site.test",
    GITHUB_CLIENT_ID: "test", GITHUB_CLIENT_SECRET: "test", ENVIRONMENT: "test",
    RATE_LIMITER: { idFromName: (id: string) => id, get: () => ({ checkLimit: async () => ({ allowed: true }) }) },
    KV: { get: async () => null }, R2: { get: vi.fn(), head: vi.fn() },
  } as unknown as Env;
  vi.stubGlobal("caches", { default: { match: vi.fn(), put: vi.fn() } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  state.resolve.mockReset().mockResolvedValue(ok(new Response("0123456789", { headers: headers() })));
  await fixture.db.insert(user).values({ id: "owner", name: "owner", email: "owner@site.test", emailVerified: true });
  const [post] = await fixture.db.insert(PostsTable).values({ title: "Media proxy fixture", slug: "media-proxy-fixture", authorId: "owner",
    status: "published", visibility: "public", publishedAt: new Date("2020-01-01"), contentJson: image, publicContentJson: image,
  }).returning({ id: PostsTable.id });
  postId = post.id;
});
afterEach(() => { fixture.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Hono media proxy response contract with real D1 ACL", () => {
  it.each(["GET", "HEAD"])("denies private %s before any origin request", async (method) => {
    await fixture.db.update(PostsTable).set({ visibility: "private" }).where(eq(PostsTable.id, postId));
    const response = await request({ method, headers: { range: "bytes=2-4" } });
    expect(response.status).toBe(404); noStore(response);
    expect(state.resolve).not.toHaveBeenCalled();
  });

  it("preserves full 200 metadata and removes upstream cookies, redirects and public cache policy", async () => {
    state.resolve.mockResolvedValue(ok(new Response("0123456789", { headers: headers({
      "set-cookie": "provider-secret=value", "location": "https://origin.test/private", "cache-control": "public, max-age=31536000",
      "cdn-cache-control": "public, max-age=31536000", "x-origin-secret": "hidden",
    }) })));
    const response = await request({ headers: { cookie: "viewer-private", authorization: "Bearer viewer", range: "bytes=2-4" } });
    expect(response.status).toBe(200); expect(await response.text()).toBe("0123456789"); noStore(response);
    for (const name of ["content-type", "content-length", "etag", "last-modified", "accept-ranges"])
      expect(response.headers.get(name)).toBe(headers()[name as keyof ReturnType<typeof headers>]);
    for (const name of ["set-cookie", "location", "x-origin-secret"]) expect(response.headers.has(name)).toBe(false);
    expect(state.resolve.mock.calls[0].slice(1)).toEqual(["s3", "clip.mp4", undefined, { method: "GET", range: "bytes=2-4", ifRange: undefined }]);
  });

  it("returns a valid 206 and preserves only the authorized requested bytes", async () => {
    state.resolve.mockResolvedValue(ok(new Response("234", { status: 206, headers: headers({ "content-range": "bytes 2-4/10", "content-length": "3" }) })));
    const response = await request({ headers: { range: "bytes=2-4", "if-range": '"v1"' } });
    expect(response.status).toBe(206); expect(await response.text()).toBe("234"); noStore(response);
    expect(response.headers.get("content-range")).toBe("bytes 2-4/10"); expect(response.headers.get("content-length")).toBe("3");
  });

  it("returns empty 416 with the object size and private headers", async () => {
    state.resolve.mockResolvedValue(ok(new Response("upstream error detail", { status: 416,
      headers: headers({ "content-range": "bytes */10", "content-length": "21" }) })));
    const response = await request({ headers: { range: "bytes=10-" } });
    expect(response.status).toBe(416); expect(await response.text()).toBe(""); noStore(response);
    expect(response.headers.get("content-range")).toBe("bytes */10"); expect(response.headers.get("content-length")).toBe("0");
  });

  it("supports owner HEAD with private metadata and no response body", async () => {
    await fixture.db.update(PostsTable).set({ visibility: "private" }).where(eq(PostsTable.id, postId));
    state.session = { user: { id: "owner", email: "owner@site.test", role: "admin" } };
    const response = await request({ method: "HEAD", headers: { range: "bytes=2-4" } });
    expect(response.status).toBe(200); expect(await response.text()).toBe(""); noStore(response);
    expect(response.headers.get("content-length")).toBe("10");
    expect(state.resolve.mock.calls[0][4]).toEqual({ method: "HEAD", range: "bytes=2-4", ifRange: undefined });
  });

  it.each([
    [206, "bytes 3-5/10", "3", "bytes=2-4", '"v1"'],
    [206, "bytes 2-4/10", "2", "bytes=2-4", '"v1"'],
    [206, "bytes 2-4/10", "3", "bytes=2-4", '"old"'],
    [206, "bytes 2-4/10", "3", "bytes=0-1,2-4", '"v1"'],
    [416, "bytes */10", "0", "bytes=2-4", '"v1"'],
    [200, "bytes 2-4/10", "3", "bytes=2-4", '"v1"'],
    [206, "bytes 0-1/9007199254740992", "2", "bytes=0-1", '"v1"'],
  ])("returns controlled private 502 for invalid range metadata %s %s", async (status, contentRange, length, range, ifRange) => {
    state.resolve.mockResolvedValue(ok(new Response("bad", { status: Number(status), headers: headers({
      "content-range": String(contentRange), "content-length": String(length),
    }) })));
    const response = await request({ headers: { range: String(range), "if-range": String(ifRange) } });
    expect(response.status).toBe(502); expect(await response.text()).not.toContain("bad"); noStore(response);
  });

  it.each([
    [{ "sec-fetch-site": "cross-site" }, 403],
    [{ "sec-fetch-site": "same-origin" }, 200],
    [{ "sec-fetch-site": "cross-site", referer: "https://site.test/post" }, 200],
    [{ "sec-fetch-site": "cross-site", referer: "https://evil.test/post" }, 403],
  ])("applies default cross-site protection before upstream %j", async (source, status) => {
    const response = await request({ headers: source }); expect(response.status).toBe(status); noStore(response);
    expect(state.resolve).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it("preserves explicit direct mode and allowlisted external origins", async () => {
    state.config = { imageHosting: { linkAccess: { mode: "direct", allowEmptyReferer: false } } } as SystemConfig;
    expect((await request({ headers: { "sec-fetch-site": "cross-site", referer: "https://evil.test/post" } })).status).toBe(200);
    state.config.imageHosting!.linkAccess = { mode: "protected", refererAllowlist: ["https://trusted.test/blog"], allowEmptyReferer: false };
    state.resolve.mockResolvedValue(ok(new Response("0123456789", { headers: headers() })));
    expect((await request({ headers: { "sec-fetch-site": "cross-site", referer: "https://www.trusted.test/post" } })).status).toBe(200);
    expect((await request()).status).toBe(403);
  });
});

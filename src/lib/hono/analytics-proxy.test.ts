import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start/server-entry", () => ({
  default: { fetch: () => new Response("Not Found", { status: 404 }) },
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(async () => ({})),
  getSiteConfig: vi.fn(async () => ({})),
}));

import { app } from "./routes";

let env: Env;
let forwarded: Request[];
let cachePut: ReturnType<typeof vi.fn>;
let pending: Promise<unknown>[];
const payload = JSON.stringify({
  type: "event",
  payload: { url: "/posts/test" },
});

beforeEach(() => {
  env = {
    BETTER_AUTH_SECRET:
      "synthetic-analytics-test-secret-at-least-32-characters",
    BETTER_AUTH_URL: "https://blog.example.com",
    ADMIN_EMAIL: "root@example.com",
    DOMAIN: "blog.example.com",
    GITHUB_CLIENT_ID: "synthetic",
    GITHUB_CLIENT_SECRET: "synthetic",
    UMAMI_SRC: "https://metrics.example.com/base?ignored=true#ignored",
  } as Env;
  forwarded = [];
  pending = [];
  cachePut = vi.fn(async () => {});
  vi.stubGlobal("caches", {
    default: { match: vi.fn(async () => undefined), put: cachePut },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      forwarded.push(request);
      return new Response("accepted", {
        status: 202,
        headers: {
          "content-type": "application/json",
          "cache-control": "public, max-age=999999",
          "set-cookie": "session=synthetic-upstream; Path=/; HttpOnly",
          "x-upstream-secret": "synthetic-private",
          "access-control-allow-origin": "*",
        },
      });
    }),
  );
});
afterEach(async () => {
  await Promise.all(pending);
  vi.unstubAllGlobals();
});

function request(path: string, init?: RequestInit) {
  return app.request(
    new Request(`https://blog.example.com${path}`, init),
    undefined,
    env,
    {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: vi.fn(),
    } as unknown as ExecutionContext,
  );
}
function mockUpstream(status: number, body: string | null = "upstream") {
  vi.mocked(fetch).mockImplementation(async (input) => {
    forwarded.push(input as Request);
    return new Response(body, {
      status,
      headers: {
        "content-type": "application/javascript",
        "cache-control": "public, max-age=999999",
        etag: '"script-v1"',
        "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
        vary: "Accept-Encoding",
        "set-cookie": "session=synthetic-upstream; Path=/; HttpOnly",
        location: "https://other.example.com/redirect",
        "x-upstream-secret": "synthetic-private",
      },
    });
  });
}

describe("analytics proxy through the actual Hono routes and cache middleware", () => {
  it.each([
    "GET",
    "POST",
    "PUT",
  ])("preserves %s method/body and allowlisted analytics headers without ambient credentials", async (method) => {
    const response = await request("/api/send?client-secret=synthetic", {
      method,
      body: method === "GET" ? undefined : payload,
      headers: {
        accept: "application/json",
        "accept-language": "zh-CN",
        "content-type": "application/json",
        referer: "https://blog.example.com/posts/test",
        "user-agent": "synthetic-browser",
        cookie: "better-auth.session_token=synthetic-cookie",
        authorization: "Bearer synthetic-authorization",
        "proxy-authorization": "Basic synthetic-proxy",
        "x-forwarded-for": "192.0.2.1",
        "x-custom-secret": "synthetic-private",
      },
    });
    expect(forwarded).toHaveLength(1);
    const outbound = forwarded[0];
    expect(outbound.url).toBe("https://metrics.example.com/api/send");
    expect(outbound.method).toBe(method);
    expect(await outbound.text()).toBe(method === "GET" ? "" : payload);
    expect(Object.fromEntries(outbound.headers)).toEqual({
      accept: "application/json",
      "accept-language": "zh-CN",
      "content-type": "application/json",
      referer: "https://blog.example.com/posts/test",
      "user-agent": "synthetic-browser",
    });
    expect(outbound.redirect).toBe("error");
    expect(outbound.credentials).toBe("omit");
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("accepted");
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.has("x-upstream-secret")).toBe(false);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(cachePut).not.toHaveBeenCalled();
  });

  it("preserves anonymous successful script delivery and its public cache lifetime", async () => {
    mockUpstream(200, "window.umami = {}; ");
    const response = await request("/stats.js", {
      headers: { "x-custom-secret": "synthetic-private" },
    });
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0].url).toBe("https://metrics.example.com/script.js");
    expect(forwarded[0].method).toBe("GET");
    expect([...forwarded[0].headers]).toEqual([]);
    expect(forwarded[0].redirect).toBe("error");
    expect(forwarded[0].credentials).toBe("omit");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("window.umami = {}; ");
    expect(response.headers.get("content-type")).toBe("application/javascript");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    expect(response.headers.get("etag")).toBe('"script-v1"');
    expect(response.headers.get("last-modified")).toBe(
      "Mon, 01 Jan 2024 00:00:00 GMT",
    );
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.has("location")).toBe(false);
    expect(response.headers.has("x-upstream-secret")).toBe(false);
    expect(cachePut).toHaveBeenCalledOnce();
  });

  it.each([
    400, 404, 429, 500, 503,
  ])("preserves upstream %s while keeping script errors out of generic error caches", async (status) => {
    mockUpstream(status);
    const response = await request("/stats.js");
    expect(response.status).toBe(status);
    expect(await response.text()).toBe("upstream");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(cachePut).not.toHaveBeenCalled();
  });

  it("retains a valid bodyless 304 script response", async () => {
    mockUpstream(304, null);
    const response = await request("/stats.js");
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
    expect(response.headers.get("etag")).toBe('"script-v1"');
    expect(cachePut).not.toHaveBeenCalled();
  });

  it.each([
    "/stats.js",
    "/api/send",
  ])("fails closed on redirects through %s with a fixed error", async (path) => {
    mockUpstream(302, "synthetic-secret-redirect");
    const response = await request(path);
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("Analytics upstream unavailable");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(cachePut).not.toHaveBeenCalled();
  });

  it.each([
    "/stats.js",
    "/api/send",
  ])("does not expose fetch exceptions from %s", async (path) => {
    vi.mocked(fetch).mockRejectedValue(new Error("synthetic-secret-error"));
    const response = await request(path);
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("Analytics upstream unavailable");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(cachePut).not.toHaveBeenCalled();
  });

  it.each([
    "not a URL",
    "https://synthetic-user:synthetic-password@metrics.example.com",
  ])("rejects an invalid or credential-bearing upstream %s before fetching", async (upstream) => {
    env.UMAMI_SRC = upstream;
    for (const path of ["/stats.js", "/api/send"]) {
      const response = await request(path);
      expect(response.status).toBe(502);
      expect(await response.text()).toBe("Analytics upstream unavailable");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(cachePut).not.toHaveBeenCalled();
  });

  it("keeps absent analytics configuration private and makes no upstream request", async () => {
    Reflect.deleteProperty(env, "UMAMI_SRC");
    for (const path of ["/stats.js", "/api/send"]) {
      const response = await request(path);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not Found");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(cachePut).not.toHaveBeenCalled();
  });
});

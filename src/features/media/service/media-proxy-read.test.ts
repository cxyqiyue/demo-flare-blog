import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, type SystemConfig } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as S3 from "@/features/image-hosting/s3/s3-upload";
import { MediaTable } from "@/lib/db/schema/media.table";
import { ok } from "@/lib/errors";
import { createNodeD1 } from "../../../../tests/node-d1";
import { resolveProxiedMedia } from "./link-access.service";
import { mediaProviderIdentity, registeredMediaIdentityError } from "./media-provider.service";

vi.mock("@/features/config/service/config.service", () => ({ getSystemConfig: vi.fn() }));
let fixture: ReturnType<typeof createNodeD1>;
let config: SystemConfig;
const env = { DOMAIN: "site.test" } as Env;
function context() {
  return { db: fixture.db, env, executionCtx: { waitUntil: vi.fn() } as unknown as ExecutionContext };
}
async function row(provider = "bed", identity: string | null = null, url = "https://cdn.test/a.png") {
  await fixture.db.insert(MediaTable).values({ provider, key: "a.png", providerIdentity: identity,
    url, fileName: "a.png", mimeType: "image/png", sizeInBytes: 10 });
}
beforeEach(() => {
  fixture = createNodeD1();
  config = { ...DEFAULT_CONFIG, imageHosting: {
    s3: { endpoint: "https://s3.test", bucket: "bucket", accessKeyId: "key", secretAccessKey: "secret" },
    webdav: { baseUrl: "https://dav.test/root", username: "dav-user", password: "dav-password" },
    apiProviders: [{ id: "bed", name: "bed", type: "imgbb", apiKey: "test-key" }],
  } };
  vi.mocked(ConfigService.getSystemConfig).mockImplementation(async () => config);
});
afterEach(() => { fixture.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("media proxy parameter and identity boundary", () => {
  it("keeps the fourth archive identity argument and passes only safe fifth-argument fields to S3", async () => {
    const identity = await mediaProviderIdentity(env, "s3", config);
    await row("s3", identity);
    const fetch = vi.spyOn(S3, "fetchS3ImageStream").mockResolvedValue(ok(new Response("bytes")));
    const result = await resolveProxiedMedia(context(), "s3", "a.png", identity, {
      method: "GET", range: "bytes=2-4", ifRange: '"v1"',
      headers: { Cookie: "viewer-cookie", Authorization: "viewer-token" },
    } as Parameters<typeof resolveProxiedMedia>[4]);
    expect(result.error).toBeNull();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ bucket: "bucket" }), "a.png", {
      method: "GET", range: "bytes=2-4", ifRange: '"v1"',
    });
    fetch.mockClear();
    expect((await resolveProxiedMedia(context(), "s3", "a.png", "changed", { method: "HEAD" })).error?.reason)
      .toBe("MEDIA_PROVIDER_CHANGED");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requires strict current identity for registered API-key legacy media", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response("registered bytes"));
    vi.stubGlobal("fetch", fetch);
    await row();
    expect((await resolveProxiedMedia(context(), "bed", "a.png")).error?.reason).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
    expect(fetch).not.toHaveBeenCalled();
    const identity = await mediaProviderIdentity(env, "bed", config);
    await fixture.db.update(MediaTable).set({ providerIdentity: identity }).where(eq(MediaTable.key, "a.png"));
    expect((await resolveProxiedMedia(context(), "bed", "a.png")).error).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [, init] = fetch.mock.calls[0];
    expect(init).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" });
    expect([...new Headers(init?.headers).keys()]).toEqual([]);
    config.imageHosting!.apiProviders![0].apiKey = "new-key";
    expect((await resolveProxiedMedia(context(), "bed", "a.png")).error?.reason).toBe("MEDIA_PROVIDER_CHANGED");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(registeredMediaIdentityError("bed", null, identity)).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
  });

  it.each(["file:///etc/passwd", "https://user:secret@cdn.test/image.png", "javascript:alert(1)"])(
    "does not fetch unsafe registered URLs %s", async (url) => {
      const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
      await row("bed", await mediaProviderIdentity(env, "bed", config), url);
      expect((await resolveProxiedMedia(context(), "bed", "a.png")).error?.reason).toBe("INVALID_URL");
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ method: "HEAD", range: "bytes=2-4", ifRange: '"v1"' }, "HEAD", null, null],
    [{ method: "GET", range: "bytes=2-4", ifRange: '"v1"' }, "GET", "bytes=2-4", '"v1"'],
    [{ method: "GET", range: "bytes=0-1,4-5" }, "GET", null, null],
    [{ method: "GET", range: "bytes=2-4", ifRange: "bad\r\nX-secret: leaked" }, "GET", null, null],
  ])("forwards only safe read headers to WebDAV %j", async (options, method, range, ifRange) => {
    await row("webdav", await mediaProviderIdentity(env, "webdav", config));
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(method === "HEAD" ? null : "body"));
    vi.stubGlobal("fetch", fetch);
    const result = await resolveProxiedMedia(context(), "webdav", "a.png", undefined,
      options as Parameters<typeof resolveProxiedMedia>[4]);
    expect(result.error).toBeNull();
    const [url, init] = fetch.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(url).toBe("https://dav.test/root/a.png");
    expect(init).toMatchObject({ method, credentials: "omit", redirect: "error" });
    expect(headers.get("authorization")).toBe(`Basic ${btoa("dav-user:dav-password")}`);
    expect(headers.get("range")).toBe(range);
    expect(headers.get("if-range")).toBe(ifRange);
    expect(headers.get("cookie")).toBeNull();
  });

  it("preserves 416 without requiring an error body and refuses redirects", async () => {
    await row("webdav", await mediaProviderIdentity(env, "webdav", config));
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 416, headers: { "content-range": "bytes */10" } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://evil.test/x" } }));
    vi.stubGlobal("fetch", fetch);
    expect((await resolveProxiedMedia(context(), "webdav", "a.png", undefined, { range: "bytes=99-" })).data?.status).toBe(416);
    expect((await resolveProxiedMedia(context(), "webdav", "a.png")).error?.reason).toBe("UPSTREAM_FETCH_FAILED");
  });
});

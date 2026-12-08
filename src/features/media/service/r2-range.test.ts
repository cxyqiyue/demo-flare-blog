import { afterEach, describe, expect, it, vi } from "vitest";
import { handleImageRequest } from "./media.service";

vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));

const key = "uploads/sample.mp4";
const bytes = "fixture bytes";
const uploaded = new Date("2026-01-02T03:04:05Z");
function object(etag = "v1", body?: string) {
  return {
    key, version: etag, size: bytes.length, etag, httpEtag: `"${etag}"`, uploaded,
    httpMetadata: { contentType: "video/mp4" },
    writeHttpMetadata(headers: Headers) { headers.set("Content-Type", "video/mp4"); },
    ...(body === undefined ? {} : { body: new Response(body).body }),
  };
}
function fixture() {
  const head = vi.fn(async () => object());
  const get = vi.fn(async (_key: string, options?: R2GetOptions) => {
    const range = options?.range as { offset: number; length: number } | undefined;
    return object("v1", range ? bytes.slice(range.offset, range.offset + range.length) : bytes);
  });
  const env = { R2: { head, get } } as unknown as Env;
  const fetch = vi.fn(() => { throw new Error("Unexpected transform fetch"); });
  vi.stubGlobal("fetch", fetch);
  const request = (headers?: HeadersInit, method = "GET") => handleImageRequest(env, key, new Request(`https://site.test/images/${key}`, { method, headers }));
  return { head, get, request, fetch };
}
function privateResponse(response: Response) {
  for (const name of ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"]) {
    expect(response.headers.get(name)).toContain("no-store");
  }
}
afterEach(() => vi.unstubAllGlobals());
describe("R2 original response protocol", () => {
  it("serves video without a transform fetch and keeps object metadata", async () => {
    const probe = fixture();
    const response = await probe.request();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("video/mp4");
    expect(response.headers.get("ETag")).toBe('"v1"');
    expect(response.headers.get("Last-Modified")).toBe(uploaded.toUTCString());
    expect(await response.text()).toBe(bytes);
    expect(probe.fetch).not.toHaveBeenCalled();
    privateResponse(response);
  });
  it("HEAD only reads metadata, ignores Range and returns no body", async () => {
    const probe = fixture();
    const response = await probe.request({ Range: "bytes=2-4" }, "HEAD");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(await response.text()).toBe("");
    expect(probe.get).not.toHaveBeenCalled();
    privateResponse(response);
  });
  it.each([
    ["bytes=0-2", 0, 2], ["bytes=8-", 8, bytes.length - 1], ["bytes=-4", bytes.length - 4, bytes.length - 1],
  ])("serves a bounded, open or suffix range: %s", async (range, start, end) => {
    const probe = fixture();
    const response = await probe.request({ Range: range });
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe(`bytes ${start}-${end}/${bytes.length}`);
    expect(await response.text()).toBe(bytes.slice(start, end + 1));
    expect(probe.get).toHaveBeenCalledWith(key, { range: { offset: start, length: end - start + 1 }, onlyIf: { etagMatches: "v1" } });
    privateResponse(response);
  });
  it("returns an empty 416 for an unsatisfiable range without reading a body", async () => {
    const probe = fixture();
    const response = await probe.request({ Range: "bytes=100-" });
    expect(response.status).toBe(416);
    expect(response.headers.get("Content-Range")).toBe(`bytes */${bytes.length}`);
    expect(await response.text()).toBe("");
    expect(probe.get).not.toHaveBeenCalled();
    privateResponse(response);
  });
  it.each(["bytes=bad", "bytes=0-1,4-5", "bytes=9007199254740992-"])("ignores malformed ranges: %s", async (range) => {
    const probe = fixture();
    const response = await probe.request({ Range: range });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(bytes);
    expect(probe.head).not.toHaveBeenCalled();
  });
  it.each(['"old"', 'W/"v1"', "invalid date"])("sends the full object for stale If-Range: %s", async (validator) => {
    const probe = fixture();
    const response = await probe.request({ Range: "bytes=0-2", "If-Range": validator });
    expect(response.status).toBe(200);
    expect(response.headers.has("Content-Range")).toBe(false);
    expect(await response.text()).toBe(bytes);
  });
  it("uses current metadata after the object changes between HEAD and conditional GET", async () => {
    const probe = fixture();
    probe.get.mockResolvedValueOnce(object("v2") as ReturnType<typeof object>);
    probe.get.mockResolvedValueOnce(object("v2", bytes));
    const response = await probe.request({ Range: "bytes=0-2" });
    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBe('"v2"');
    expect(response.headers.has("Content-Range")).toBe(false);
    expect(await response.text()).toBe(bytes);
    expect(probe.get).toHaveBeenCalledTimes(2);
    privateResponse(response);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import app from "./favicon.route";

const request = () => app.request("/favicon?domain=attacker.example");
const icon = (body: BodyInit = "icon", type = "image/png") =>
  new Response(body, { headers: { "Content-Type": type } });
function expectInert(response: Response) {
  expect(response.headers.get("Content-Security-Policy")).toContain("sandbox");
  expect(response.headers.get("Content-Security-Policy")).toContain(
    "default-src 'none'",
  );
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("favicon proxy response boundary", () => {
  it("sandboxes SVG even when opened as a same-origin document", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(icon(svg, "image/svg+xml; charset=utf-8")),
    );
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await response.text()).toBe(svg);
    expectInert(response);
  });
  it.each([
    "text/html",
    "image/not-a-real-format",
    "application/xml",
  ])("rejects %s and recovers with the next source", async (type) => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(icon("bad", type))
      .mockResolvedValueOnce(icon("safe"));
    vi.stubGlobal("fetch", fetcher);
    const response = await request();
    expect(await response.text()).toBe("safe");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expectInert(response);
  });
  it("caps streamed bytes without trusting Content-Length", async () => {
    let canceled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(256 * 1024));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        canceled = true;
      },
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(icon(stream))
        .mockResolvedValueOnce(icon("fallback")),
    );
    const response = await request();
    expect(await response.text()).toBe("fallback");
    expect(canceled).toBe(true);
    expectInert(response);
  });
  it("rejects an oversized declared length before reading", async () => {
    const response = icon("bad");
    response.headers.set("Content-Length", "999999");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(response)
        .mockResolvedValueOnce(icon("fallback")),
    );
    expect(await (await request()).text()).toBe("fallback");
  });
  it("times out a stalled body and uses the next provider", async () => {
    vi.useFakeTimers();
    let canceled = false;
    const stream = new ReadableStream({
      cancel() {
        canceled = true;
      },
    });
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(icon(stream))
      .mockResolvedValueOnce(icon("fallback"));
    vi.stubGlobal("fetch", fetcher);
    const pending = request();
    await vi.advanceTimersByTimeAsync(3000);
    const response = await pending;
    expect(await response.text()).toBe("fallback");
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    expect(canceled).toBe(true);
  });
  it("secures error responses and bounds a total source outage", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const pending = request();
    await vi.advanceTimersByTimeAsync(9000);
    const response = await pending;
    expect(response.status).toBe(404);
    expectInert(response);
    const invalid = await app.request("/favicon?domain=https://invalid");
    expect(invalid.status).toBe(400);
    expectInert(invalid);
  });
});

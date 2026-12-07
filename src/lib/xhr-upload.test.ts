import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeResponse {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  kind?: "network" | "timeout";
  delayMs?: number;
  progress?: number[];
  onAccepted?: () => void;
}

class FakeXMLHttpRequest {
  static queue: FakeResponse[] = [];
  static sent: FakeXMLHttpRequest[] = [];

  status = 0;
  responseText = "";
  timeout = 0;
  responseType = "";
  method = "";
  url = "";
  upload: {
    onprogress:
      | ((event: {
          lengthComputable: boolean;
          loaded: number;
          total: number;
        }) => void)
      | null;
  } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private responseHeaders: Record<string, string> = {};
  private delivery?: ReturnType<typeof setTimeout>;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  getResponseHeader(name: string): string | null {
    return this.responseHeaders[name.toLowerCase()] ?? null;
  }

  send(): void {
    FakeXMLHttpRequest.sent.push(this);
    const response = FakeXMLHttpRequest.queue.shift();
    if (!response) throw new Error("FakeXMLHttpRequest: no queued response");
    // The server can commit its upload even when the response is later lost.
    response.onAccepted?.();
    this.delivery = setTimeout(
      () => this.deliver(response),
      response.delayMs ?? 0,
    );
  }

  abort(): void {
    clearTimeout(this.delivery);
    this.onabort?.();
  }

  private deliver(response: FakeResponse): void {
    for (const loaded of response.progress ?? []) {
      this.upload.onprogress?.({ lengthComputable: true, loaded, total: 100 });
    }
    if (response.kind === "network") {
      this.onerror?.();
      return;
    }
    if (response.kind === "timeout") {
      this.ontimeout?.();
      return;
    }
    this.status = response.status ?? 200;
    this.responseText = response.body ?? "";
    this.responseHeaders = Object.fromEntries(
      Object.entries(response.headers ?? {}).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    );
    this.onload?.();
  }
}

function makeFormData(): FormData {
  const formData = new FormData();
  formData.append("file", new File(["x"], "a.png", { type: "image/png" }));
  return formData;
}

function ingressRateLimit(): FakeResponse {
  return {
    status: 429,
    body: JSON.stringify({
      code: "RATE_LIMITED",
      message: "Too Many Requests",
      retryAfterMs: 1000,
    }),
    headers: { "Retry-After": "1" },
  };
}

const success: FakeResponse = {
  status: 200,
  body: JSON.stringify({ ok: true, data: { url: "https://x/y.png" } }),
};

let xhrUpload: typeof import("./xhr-upload")["xhrUpload"];

describe("xhrUpload retry behavior", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    // Each test gets a fresh scheduler clock and queue as well as a fresh XHR.
    vi.resetModules();
    vi.stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);
    FakeXMLHttpRequest.queue = [];
    FakeXMLHttpRequest.sent = [];
    ({ xhrUpload } = await import("./xhr-upload"));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("retries a confirmed ingress 429 honoring Retry-After, then succeeds", async () => {
    FakeXMLHttpRequest.queue.push(ingressRateLimit(), success);

    const progress: number[] = [];
    const promise = xhrUpload<{ url: string }>({
      url: "/api/image-hosting/upload/comment",
      formData: makeFormData(),
      onProgress: (fraction) => progress.push(fraction),
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await promise).toEqual({
      ok: true,
      data: { url: "https://x/y.png" },
    });
    expect(FakeXMLHttpRequest.sent).toHaveLength(2);
    expect(progress).toEqual([1, 0, 1]);
  });

  it("exhausts max attempts on persistent confirmed ingress 429", async () => {
    for (let i = 0; i < 5; i++) {
      FakeXMLHttpRequest.queue.push(ingressRateLimit());
    }

    const promise = xhrUpload({
      url: "/api/image-hosting/upload/comment",
      formData: makeFormData(),
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await promise).toEqual({ ok: false, message: "Too Many Requests" });
    expect(FakeXMLHttpRequest.sent).toHaveLength(3);
  });

  it.each([
    { body: "<html>rate limited</html>" },
    { body: JSON.stringify({ ok: false, message: "Provider throttled" }) },
    { body: JSON.stringify({ code: "UPSTREAM_RATE_LIMITED" }) },
  ])("does not infer an unstarted upload from an arbitrary 429: $body", async ({
    body,
  }) => {
    FakeXMLHttpRequest.queue.push({ status: 429, body }, success);

    const promise = xhrUpload({
      url: "/api/image-hosting/upload",
      formData: makeFormData(),
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect((await promise).ok).toBe(false);
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
  });

  it.each([
    { status: 413, message: "File too large" },
    { status: 422, message: "Image rejected" },
  ])("does not retry a handled rejection with HTTP $status", async ({
    status,
    message,
  }) => {
    FakeXMLHttpRequest.queue.push(
      { status, body: JSON.stringify({ ok: false, message }) },
      success,
    );

    const promise = xhrUpload({
      url: "/api/image-hosting/upload",
      formData: makeFormData(),
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await promise).toEqual({ ok: false, message });
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
  });

  it.each([
    "network",
    "timeout",
  ] as const)("does not duplicate an accepted server write after a %s failure", async (kind) => {
    const accepted = vi.fn();
    FakeXMLHttpRequest.queue.push(
      { kind, onAccepted: accepted },
      { ...success, onAccepted: accepted },
    );
    const progress = vi.fn();
    const promise = xhrUpload({
      url: "/api/image-hosting/upload",
      formData: makeFormData(),
      onProgress: progress,
      maxAttempts: 10,
    });
    await vi.advanceTimersByTimeAsync(400_000);

    expect(await promise).toEqual({
      ok: false,
      message: kind === "network" ? "Network error" : "Upload timed out",
    });
    expect(accepted).toHaveBeenCalledTimes(1);
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
    expect(FakeXMLHttpRequest.sent[0].method).toBe("POST");
    expect(progress).toHaveBeenCalledExactlyOnceWith(1);
  });

  it.each([
    500, 502, 503, 504,
  ])("does not retry an unknown HTTP %s outcome", async (status) => {
    FakeXMLHttpRequest.queue.push(
      { status, body: JSON.stringify({ code: "RATE_LIMITED" }) },
      success,
    );

    const promise = xhrUpload({
      url: "/api/media/upload/provider",
      formData: makeFormData(),
      maxAttempts: 10,
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await promise).toEqual({
      ok: false,
      message: `Upload failed (HTTP ${status})`,
    });
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
  });

  it("does not resend after an unparseable successful response", async () => {
    FakeXMLHttpRequest.queue.push({ status: 200, body: "truncated" }, success);
    const promise = xhrUpload({
      url: "/api/media/upload",
      formData: makeFormData(),
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect((await promise).ok).toBe(false);
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
  });

  it("keeps byte progress and the successful result", async () => {
    FakeXMLHttpRequest.queue.push({ ...success, progress: [25, 50, 200] });
    const progress = vi.fn();
    const promise = xhrUpload({
      url: "/api/media/upload",
      formData: makeFormData(),
      onProgress: progress,
      timeoutMs: 12_345,
    });
    await vi.advanceTimersByTimeAsync(1);

    expect((await promise).ok).toBe(true);
    expect(progress.mock.calls.map(([fraction]) => fraction)).toEqual([
      0.25, 0.5, 1, 1,
    ]);
    expect(FakeXMLHttpRequest.sent[0].timeout).toBe(12_345);
  });

  it("does not send when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const promise = xhrUpload({
      url: "/api/media/upload",
      formData: makeFormData(),
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(await promise).toEqual({ ok: false, message: "Upload aborted" });
    expect(FakeXMLHttpRequest.sent).toHaveLength(0);
  });

  it("aborts an in-flight request without retrying", async () => {
    FakeXMLHttpRequest.queue.push({ ...success, delayMs: 1000 }, success);
    const controller = new AbortController();
    const promise = xhrUpload({
      url: "/api/media/upload",
      formData: makeFormData(),
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await promise).toEqual({ ok: false, message: "Upload aborted" });
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
  });

  it("does not send a delayed rate-limit retry after abort", async () => {
    FakeXMLHttpRequest.queue.push(ingressRateLimit(), success);
    const controller = new AbortController();
    const promise = xhrUpload({
      url: "/api/image-hosting/upload/comment",
      formData: makeFormData(),
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await promise).toEqual({ ok: false, message: "Upload aborted" });
    expect(FakeXMLHttpRequest.sent).toHaveLength(1);
  });
});

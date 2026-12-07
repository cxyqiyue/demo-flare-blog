/**
 * XMLHttpRequest upload client: fetch cannot observe upload progress,
 * so we use XHR's upload.onprogress to get real byte-level progress
 * (fraction in [0,1]).
 *
 * Response contract (matches the Hono upload routes):
 * - 2xx: { ok: true, data: ... }
 * - non-2xx / parse failure: { ok: false, message }
 *
 * Upload POSTs are not idempotent. A lost response, timeout or server error
 * can follow a successful remote write, so those outcomes are never retried.
 * Only the application's ingress RATE_LIMITED response is safe to retry:
 * that middleware rejects the request before the upload handler runs.
 * Retries use exponential backoff and honor the Retry-After header.
 *
 * Every attempt also runs inside a global upload slot (see
 * ./upload-scheduler) so pasting/dropping many images paces requests
 * instead of firing them all concurrently.
 */
import { withUploadSlot } from "./upload-scheduler";

export interface XhrUploadOptions {
  url: string;
  formData: FormData;
  /** Progress callback; fraction in [0,1]. Invoked at least once per request. */
  onProgress?: (fraction: number) => void;
  /** Timeout in milliseconds; default 120s (applies per attempt) */
  timeoutMs?: number;
  /** Total attempts for confirmed ingress rate limits; default 3. */
  maxAttempts?: number;
  /** Abort the current attempt and prevent retrying. */
  signal?: AbortSignal;
}

export type XhrUploadResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string };

type UploadResponse<T> = {
  ok?: boolean;
  data?: T;
  message?: string;
  code?: string;
};

const MAX_BACKOFF_MS = 15_000;

function isIngressRateLimit(status: number, code: unknown): boolean {
  // A bare 429 or an upstream provider's rejection does not prove that the
  // upload was never started. Only our pre-handler limiter uses this code.
  return status === 429 && code === "RATE_LIMITED";
}

/** Parse the Retry-After header. Spec value is seconds; be lenient with ms values too. */
function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (!Number.isFinite(seconds)) return null;
  const ms = seconds <= 3600 ? seconds * 1000 : seconds;
  return Math.min(Math.max(ms, 500), MAX_BACKOFF_MS);
}

function backoffDelayMs(attemptIndex: number, retryAfterMs: number | null) {
  if (retryAfterMs !== null) return retryAfterMs;
  const exponential = Math.min(1000 * 2 ** attemptIndex, 8000);
  const jitter = Math.random() * 300;
  return Math.min(exponential + jitter, MAX_BACKOFF_MS);
}

interface AttemptOutcome<T> {
  result: XhrUploadResult<T>;
  retryable: boolean;
  retryAfterMs: number | null;
}

function attemptUpload<T>(
  options: Pick<
    XhrUploadOptions,
    "url" | "formData" | "onProgress" | "timeoutMs" | "signal"
  >,
): Promise<AttemptOutcome<T>> {
  const { url, formData, onProgress, timeoutMs = 120_000, signal } = options;

  if (signal?.aborted) {
    return Promise.resolve({
      result: { ok: false, message: "Upload aborted" },
      retryable: false,
      retryAfterMs: null,
    });
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    const abort = () => xhr.abort();
    signal?.addEventListener("abort", abort, { once: true });
    xhr.open("POST", url, true);
    xhr.timeout = timeoutMs;
    xhr.responseType = "text";

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable || event.total <= 0) return;
        onProgress(Math.min(1, event.loaded / event.total));
      };
    }

    const finish = (
      result: XhrUploadResult<T>,
      extra: Pick<AttemptOutcome<T>, "retryable" | "retryAfterMs">,
    ) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      onProgress?.(1);
      resolve({ result, ...extra });
    };

    xhr.onload = () => {
      let parsed: UploadResponse<T> | null = null;
      try {
        parsed = JSON.parse(xhr.responseText) as UploadResponse<T> | null;
      } catch {
        parsed = null;
      }

      if (
        xhr.status >= 200 &&
        xhr.status < 300 &&
        parsed &&
        parsed.ok === true &&
        parsed.data !== undefined
      ) {
        finish(
          { ok: true, data: parsed.data },
          { retryable: false, retryAfterMs: null },
        );
        return;
      }

      finish(
        {
          ok: false,
          message:
            (parsed && parsed.message) || `Upload failed (HTTP ${xhr.status})`,
        },
        {
          retryable: isIngressRateLimit(xhr.status, parsed?.code),
          retryAfterMs: parseRetryAfterMs(xhr.getResponseHeader("Retry-After")),
        },
      );
    };

    xhr.onerror = () =>
      finish(
        { ok: false, message: "Network error" },
        { retryable: false, retryAfterMs: null },
      );
    xhr.ontimeout = () =>
      finish(
        { ok: false, message: "Upload timed out" },
        { retryable: false, retryAfterMs: null },
      );
    xhr.onabort = () =>
      finish(
        { ok: false, message: "Upload aborted" },
        { retryable: false, retryAfterMs: null },
      );

    xhr.send(formData);
  });
}

export async function xhrUpload<T = unknown>(
  options: XhrUploadOptions,
): Promise<XhrUploadResult<T>> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);

  for (let attemptIndex = 0; ; attemptIndex++) {
    const outcome = await withUploadSlot(() => attemptUpload<T>(options));

    if (
      !outcome.retryable ||
      options.signal?.aborted ||
      attemptIndex >= maxAttempts - 1
    ) {
      return outcome.result;
    }

    if (attemptIndex === 0) options.onProgress?.(0);
    if (options.signal?.aborted) {
      return { ok: false, message: "Upload aborted" };
    }
    await new Promise((resolveSleep) =>
      setTimeout(
        resolveSleep,
        backoffDelayMs(attemptIndex, outcome.retryAfterMs),
      ),
    );
  }
}

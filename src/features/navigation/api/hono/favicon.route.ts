import { Hono } from "hono";

const app = new Hono<{ Bindings: Env }>();

const DOMAIN_PATTERN =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const MAX_ICON_BYTES = 256 * 1024;
const SOURCE_TIMEOUT_MS = 3000;
const IMAGE_TYPES = new Set([
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
]);
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
};

const FAVICON_SOURCES = (domain: string) => [
  `https://${domain}/favicon.ico`,
  `https://icons.duckduckgo.com/ip3/${domain}.ico`,
  `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
];

async function readIcon(
  response: Response,
  signal: AbortSignal,
): Promise<ArrayBuffer | null> {
  if (!response.body) return null;
  if (signal.aborted) {
    void response.body.cancel().catch(() => {});
    return null;
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (declaredLength > MAX_ICON_BYTES) {
    await response.body.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const cancelRead = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancelRead, { once: true });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return null;
      if (done) break;
      length += value.byteLength;
      if (length > MAX_ICON_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", cancelRead);
    reader.releaseLock();
  }
  if (length === 0) return null;
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

/** Fetch icons with bounded memory/time; SVG documents must remain inert. */
app.get("/favicon", async (c) => {
  const domain = (c.req.query("domain") ?? "").trim().toLowerCase();
  if (!domain || domain.length > 253 || !DOMAIN_PATTERN.test(domain)) {
    return new Response("Bad Request", {
      status: 400,
      headers: SECURITY_HEADERS,
    });
  }

  for (const source of FAVICON_SOURCES(domain)) {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // Race the complete read as well as fetch: a peer may send headers then stall.
    const expired = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, SOURCE_TIMEOUT_MS);
    });
    try {
      const icon = await Promise.race([
        (async () => {
          const response = await fetch(source, {
            redirect: "follow",
            signal: controller.signal,
            cf: { cacheTtl: 86400, cacheEverything: true },
          });
          const contentType = (response.headers.get("content-type") ?? "")
            .split(";", 1)[0]
            .trim()
            .toLowerCase();
          if (!response.ok || !IMAGE_TYPES.has(contentType)) {
            await response.body?.cancel();
            return null;
          }
          const body = await readIcon(response, controller.signal);
          return body ? { body, contentType } : null;
        })(),
        expired,
      ]);
      if (icon) {
        return new Response(icon.body, {
          headers: {
            ...SECURITY_HEADERS,
            "Content-Type": icon.contentType,
            "Cache-Control":
              "public, max-age=86400, stale-while-revalidate=604800",
          },
        });
      }
    } catch {
      // Try the next source after malformed, oversized or failed responses.
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      controller.abort();
    }
  }
  return new Response("Not Found", { status: 404, headers: SECURITY_HEADERS });
});

export default app;

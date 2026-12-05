import { AgentApiError } from "@/features/agent-api/contracts";

export const MCP_BODY_LIMIT = 15 * 1024 * 1024;

/** Bound actual streamed bytes, including requests without an honest Content-Length. */
export async function boundMcpRequestBody(
  request: Request,
  maximum = MCP_BODY_LIMIT,
): Promise<Request> {
  if (!request.body) return request;
  const tooLarge = () =>
    new AgentApiError(
      "BODY_TOO_LARGE",
      413,
      "The MCP request body is too large.",
    );
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maximum) {
    await request.body.cancel().catch(() => {});
    throw tooLarge();
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maximum) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const headers = new Headers(request.headers);
  headers.set("content-length", String(size));
  return new Request(request, { headers, body });
}

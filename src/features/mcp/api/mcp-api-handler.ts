import { WorkerEntrypoint } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp";
import { AgentApiError } from "@/features/agent-api/contracts";
import { AGENT_NO_STORE_HEADERS } from "@/features/agent-api/headers";
import { getDb } from "@/lib/db";
import { createMcpServer } from "../service/mcp.server";
import { resolveMcpAuthorization } from "../service/mcp-authorization";
import { boundMcpRequestBody } from "../utils/mcp-body-limit";
import {
  applyMcpOriginPolicy,
  createInvalidOriginResponse,
  isAllowedMcpOrigin,
} from "../utils/mcp-origin";

export async function handleMcpRequest(
  request: Request,
  env: Env,
  executionCtx: ExecutionContext,
) {
  let response: Response;
  try {
    if (!isAllowedMcpOrigin(request))
      return noStore(createInvalidOriginResponse());
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const limiter = env.RATE_LIMITER.get(
      env.RATE_LIMITER.idFromName(`article-mcp:ip:${ip}:authentication`),
    );
    const budget = await limiter.checkLimit({ capacity: 60, interval: "1m" });
    if (!budget.allowed)
      return noStore(
        applyMcpOriginPolicy(
          request,
          new Response("Too many requests", {
            status: 429,
            headers: {
              "Retry-After": String(
                Math.max(1, Math.ceil((budget.retryAfterMs ?? 60000) / 1000)),
              ),
            },
          }),
        ),
      );
    const db = getDb(env);
    const authorization = await resolveMcpAuthorization({ db, env }, request);
    if (!authorization)
      return noStore(
        applyMcpOriginPolicy(
          request,
          new Response("Unauthorized", { status: 401 }),
        ),
      );
    request = await boundMcpRequestBody(request);
    const server = await createMcpServer({
      db,
      env,
      executionCtx,
      ...authorization,
      requestOrigin: new URL(request.url).origin,
      requestIp: ip,
    });
    response = await createMcpHandler(
      server as unknown as Parameters<typeof createMcpHandler>[0],
      {
        authContext: { props: { subject: authorization.principal.subject } },
        route: "/mcp",
      },
    )(request, env, executionCtx);
    if (response.status >= 500)
      response = new Response("Article automation request failed.", {
        status: 500,
      });
  } catch (error) {
    // No request body, bearer, or infrastructure exception is exposed to clients/logs.
    response = new Response(
      error instanceof AgentApiError
        ? error.message
        : "Article automation request failed.",
      {
        status: error instanceof AgentApiError ? error.status : 500,
      },
    );
  }
  return noStore(applyMcpOriginPolicy(request, response));
}
function noStore(response: Response) {
  const result = new Response(response.body, response);
  for (const [name, value] of Object.entries(AGENT_NO_STORE_HEADERS))
    result.headers.set(name, value);
  return result;
}
export class McpApiHandler extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    return handleMcpRequest(request, this.env, this.ctx as ExecutionContext);
  }
}

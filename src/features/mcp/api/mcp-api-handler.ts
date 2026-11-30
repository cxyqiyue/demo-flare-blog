import { WorkerEntrypoint } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp";
import { getDb } from "@/lib/db";
import { createMcpServer } from "../service/mcp.server";
import { resolveMcpAuthorization } from "../service/mcp-authorization";
import {
  applyMcpOriginPolicy,
  createInvalidOriginResponse,
  isAllowedMcpOrigin,
} from "../utils/mcp-origin";

export class McpApiHandler extends WorkerEntrypoint<Env> {
  async fetch(request: Request) {
    if (!isAllowedMcpOrigin(request)) {
      return createInvalidOriginResponse();
    }

    const executionCtx = this.ctx as ExecutionContext;
    const db = getDb(this.env);
    const authorization = await resolveMcpAuthorization(
      { db, env: this.env },
      request,
    );
    if (!authorization) {
      return applyMcpOriginPolicy(
        request,
        new Response("Unauthorized", { status: 401 }),
      );
    }
    const server = await createMcpServer({
      db,
      env: this.env,
      executionCtx,
      ...authorization,
    });

    const response = await createMcpHandler(
      server as unknown as Parameters<typeof createMcpHandler>[0],
      {
        authContext: {
          props: { ...authorization.principal },
        },
        route: "/mcp",
      },
    )(request, this.env, executionCtx);

    return applyMcpOriginPolicy(request, response);
  }
}

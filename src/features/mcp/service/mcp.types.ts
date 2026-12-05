import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AutomationIdentity } from "@/features/agent-api/automation";
import type { AgentPrincipal } from "@/features/agent-api/security";
import type { OAuthPrincipal } from "@/features/oauth-provider/schema/oauth-provider.schema";

export interface McpToolContext {
  db: DB;
  env: Env;
  executionCtx: ExecutionContext;
  principal: OAuthPrincipal;
  session: Session;
  agentPrincipal?: AgentPrincipal;
  automation?: AutomationIdentity;
  requestOrigin?: string;
  requestIp?: string;
}

export type McpToolRegistrar = (
  server: McpServer,
  context: McpToolContext,
) => void;

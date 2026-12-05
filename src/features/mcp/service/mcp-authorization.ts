import { keyPrincipal } from "@/features/agent-api/security";

/** MCP uses the same mode-bound, super-administrator article credentials as HTTP. */
export async function resolveMcpAuthorization(
  context: DbContext,
  request: Request,
) {
  const match = /^Bearer\s+(\S+)$/i.exec(
    request.headers.get("authorization") ?? "",
  );
  if (!match) return null;
  const agentPrincipal = await keyPrincipal(
    context.db,
    context.env,
    match[1],
    "mcp",
  );
  if (!agentPrincipal?.automation) return null;
  return {
    session: agentPrincipal.session,
    agentPrincipal,
    automation: agentPrincipal.automation,
    // Kept only for the existing MCP context shape. Article tools use agentPrincipal scopes.
    principal: {
      clientId: null,
      subject: agentPrincipal.session.user.id,
      scopes: agentPrincipal.scopes.filter(
        (scope) => scope !== "taxonomy:read",
      ),
    },
  };
}

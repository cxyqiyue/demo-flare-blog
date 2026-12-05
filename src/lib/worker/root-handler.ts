import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { handleMcpRequest } from "@/features/mcp/api/mcp-api-handler";
import { createWorkersOAuthProviderOptions } from "@/features/oauth-provider/oauth-provider.config";
import { appWorkerHandler } from "./app-handler";

let oauthProvider: OAuthProvider<Env> | null = null;

function getOAuthProvider() {
  if (oauthProvider) {
    return oauthProvider;
  }

  oauthProvider = new OAuthProvider(
    createWorkersOAuthProviderOptions({
      apiHandlers: {},
      defaultHandler: appWorkerHandler,
    }),
  );

  return oauthProvider;
}

export function handleRootRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
) {
  const pathname = new URL(request.url).pathname;
  if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
    return handleMcpRequest(request, env, ctx);
  }
  return getOAuthProvider().fetch(request, env, ctx);
}

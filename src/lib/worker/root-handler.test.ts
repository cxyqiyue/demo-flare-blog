import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mcp: vi.fn(),
  oauthFetch: vi.fn(),
  options: vi.fn(),
  appFetch: vi.fn(),
}));
vi.mock("@cloudflare/workers-oauth-provider", () => ({
  OAuthProvider: class {
    constructor(options: unknown) {
      mocks.options(options);
    }
    fetch = mocks.oauthFetch;
  },
}));
vi.mock("@/features/mcp/api/mcp-api-handler", () => ({
  handleMcpRequest: mocks.mcp,
}));
vi.mock("@/features/oauth-provider/oauth-provider.config", () => ({
  createWorkersOAuthProviderOptions: (options: unknown) => options,
}));
vi.mock("./app-handler", () => ({
  appWorkerHandler: { fetch: mocks.appFetch },
}));

import { handleRootRequest } from "./root-handler";

const env = {} as Env;
const ctx = {} as ExecutionContext;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.mcp.mockResolvedValue(new Response("mcp", { status: 200 }));
  mocks.oauthFetch.mockResolvedValue(new Response("oauth", { status: 200 }));
});
describe("root MCP transport dispatch", () => {
  it.each([
    "/mcp",
    "/mcp/",
    "/mcp/messages",
  ])("routes %s directly to MCP so OAuth does not pre-reject an AFK credential", async (path) => {
    const request = new Request(`https://blog.example${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer afk_${"a".repeat(24)}.${"b".repeat(64)}`,
      },
    });
    expect(await (await handleRootRequest(request, env, ctx)).text()).toBe(
      "mcp",
    );
    expect(mocks.mcp).toHaveBeenCalledExactlyOnceWith(request, env, ctx);
    expect(mocks.oauthFetch).not.toHaveBeenCalled();
    expect(mocks.appFetch).not.toHaveBeenCalled();
  });
  it("leaves MCP authentication failure with the MCP handler without falling back to OAuth", async () => {
    mocks.mcp.mockResolvedValue(new Response("unauthorized", { status: 401 }));
    expect(
      (
        await handleRootRequest(
          new Request("https://blog.example/mcp"),
          env,
          ctx,
        )
      ).status,
    ).toBe(401);
    expect(mocks.oauthFetch).not.toHaveBeenCalled();
  });
  it.each([
    "/",
    "/api/v1/posts",
    "/oauth/authorize",
    "/mcpx",
    "/mcp-example",
  ])("keeps %s in the existing OAuth/application dispatch", async (path) => {
    const request = new Request(`https://blog.example${path}`);
    expect(await (await handleRootRequest(request, env, ctx)).text()).toBe(
      "oauth",
    );
    expect(mocks.oauthFetch).toHaveBeenCalledExactlyOnceWith(request, env, ctx);
    expect(mocks.mcp).not.toHaveBeenCalled();
  });
});

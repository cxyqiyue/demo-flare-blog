import type { GrantType } from "@cloudflare/workers-oauth-provider";
import { describe, expect, it, vi } from "vitest";

vi.mock("@cloudflare/workers-oauth-provider", () => ({ getOAuthApi: vi.fn() }));

import { createWorkersOAuthProviderOptions } from "./oauth-provider.config";

describe("OAuth token downscoping", () => {
  const options = createWorkersOAuthProviderOptions({
    apiHandlers: {},
    defaultHandler: { fetch: () => new Response("ok") },
  });
  const callback = options.tokenExchangeCallback!;
  it.each([
    "authorization_code",
    "refresh_token",
    "urn:ietf:params:oauth:grant-type:token-exchange",
  ] as const)("does not widen %s", async (grantType) => {
    const result = await callback({
      grantType: grantType as GrantType,
      clientId: "c",
      userId: "u",
      scope: ["posts:read"],
      requestedScope: ["posts:read", "posts:write"],
      props: { scopes: ["posts:read", "posts:write"] },
    });
    expect(result?.accessTokenScope).toEqual(["posts:read"]);
    expect(result?.accessTokenProps.scopes).toEqual(["posts:read"]);
  });
  it("preserves an explicitly empty requested scope", async () => {
    const result = await callback({
      grantType: "refresh_token" as GrantType,
      clientId: "c",
      userId: "u",
      scope: ["posts:read"],
      requestedScope: [],
      props: {},
    });
    expect(result?.accessTokenScope).toEqual([]);
  });
});

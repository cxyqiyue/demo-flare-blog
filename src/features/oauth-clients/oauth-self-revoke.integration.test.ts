import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getOAuthHelpers } from "@/features/oauth-provider/oauth-provider.config";
import * as OAuthClientService from "./service/oauth-client.service";

describe("OAuth self-revocation real provider/KV boundary", () => {
  it("a demoted owner revokes their own grant, never another owner's grant", async () => {
    const oauth = getOAuthHelpers(env);
    const client = await oauth.createClient({
      clientName: "Revocation test",
      redirectUris: ["https://client.example.com/callback"],
      tokenEndpointAuthMethod: "none",
    });
    const scopes = ["posts:read"];
    for (const userId of ["owner-a", "owner-b"]) {
      const authRequest = await oauth.parseAuthRequest(
        new Request(
          `http://localhost:3000/oauth/consent?response_type=code&client_id=${encodeURIComponent(client.clientId)}&redirect_uri=${encodeURIComponent(client.redirectUris[0])}&scope=posts%3Aread&code_challenge=challenge&code_challenge_method=S256`,
        ),
      );
      await oauth.completeAuthorization({
        request: authRequest,
        userId,
        scope: scopes,
        metadata: {},
        props: { subject: userId, scopes },
      });
    }
    const ownerA = await oauth.listUserGrants("owner-a");
    const ownerB = await oauth.listUserGrants("owner-b");
    expect(ownerA.items).toHaveLength(1);
    expect(ownerB.items).toHaveLength(1);
    const context = {
      env,
      session: { user: { id: "owner-a", role: null } },
    } as unknown as AuthContext;
    await OAuthClientService.deleteOAuthConnection(context, ownerB.items[0].id);
    expect((await oauth.listUserGrants("owner-b")).items).toHaveLength(1);
    expect((await oauth.listUserGrants("owner-a")).items).toHaveLength(1);
    await OAuthClientService.deleteOAuthConnection(context, ownerA.items[0].id);
    expect((await oauth.listUserGrants("owner-a")).items).toHaveLength(0);
    expect((await oauth.listUserGrants("owner-b")).items).toHaveLength(1);
  });
});

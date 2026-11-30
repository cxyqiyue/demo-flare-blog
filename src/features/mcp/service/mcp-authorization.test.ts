import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveMcpAuthorization } from "./mcp-authorization";

const mocks = vi.hoisted(() => ({ unwrap: vi.fn(), findUser: vi.fn() }));
vi.mock("@/features/oauth-provider/oauth-provider.config", () => ({
  getOAuthHelpers: () => ({ unwrapToken: mocks.unwrap }),
}));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));

const now = Math.floor(Date.now() / 1000);
const token = {
  id: "token-id",
  grantId: "grant-id",
  userId: "owner-a",
  createdAt: now - 1,
  expiresAt: now + 100,
  scope: ["posts:read"],
  grant: {
    clientId: "client",
    scope: ["posts:read", "posts:write"],
    props: { userId: "owner-b", scopes: ["posts:read", "posts:write"] },
  },
};
const actor = {
  id: "owner-a",
  email: "a@example.com",
  role: "admin",
  name: "A",
  image: null,
  emailVerified: true,
  banned: false,
  banReason: null,
  banExpires: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const context = {
  db: { query: { user: { findFirst: mocks.findUser } } },
  env: { ADMIN_EMAIL: "root@example.com" },
} as unknown as DbContext;
const request = () =>
  new Request("https://blog.example/mcp", {
    headers: { authorization: "Bearer opaque-token" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.unwrap.mockResolvedValue(token);
  mocks.findUser.mockResolvedValue(actor);
});
describe("MCP effective authorization", () => {
  it("uses token scope and subject even when stored grant props are broader", async () => {
    const result = await resolveMcpAuthorization(context, request());
    expect(result?.principal).toEqual({
      clientId: "client",
      subject: "owner-a",
      scopes: ["posts:read"],
    });
    expect(result?.session.user.id).toBe("owner-a");
    expect(result?.session.user.role).toBe("admin");
  });
  it.each([
    ["deleted user", null],
    ["demoted user", { ...actor, role: "user" }],
    ["permanent ban", { ...actor, banned: true }],
    [
      "temporary ban",
      { ...actor, banned: true, banExpires: Date.now() + 10_000 },
    ],
  ])("rejects %s even with a still-valid OAuth token", async (_label, user) => {
    mocks.findUser.mockResolvedValue(user);
    expect(await resolveMcpAuthorization(context, request())).toBeNull();
  });
  it("allows the configured super-admin even if the database role is user", async () => {
    mocks.findUser.mockResolvedValue({
      ...actor,
      role: "user",
      email: "root@example.com",
    });
    expect(await resolveMcpAuthorization(context, request())).not.toBeNull();
  });
  it("rejects expired, revoked, missing, or malformed bearer credentials", async () => {
    mocks.unwrap.mockResolvedValue({ ...token, expiresAt: now - 1 });
    expect(await resolveMcpAuthorization(context, request())).toBeNull();
    mocks.unwrap.mockResolvedValue(null);
    expect(await resolveMcpAuthorization(context, request())).toBeNull();
    expect(
      await resolveMcpAuthorization(
        context,
        new Request("https://blog.example/mcp"),
      ),
    ).toBeNull();
  });
});

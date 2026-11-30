import { describe, expect, it, vi } from "vitest";

const guards = vi.hoisted(() => ({ auth: {}, superAdmin: {} }));
vi.mock("@/lib/middlewares", () => ({
  authMiddleware: guards.auth,
  superAdminMiddleware: guards.superAdmin,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let middleware: unknown[] = [];
    const builder = {
      middleware: (value: unknown[]) => {
        middleware = value;
        return builder;
      },
      inputValidator: () => builder,
      handler: (handler: object) =>
        Object.assign(handler, { guards: middleware }),
    };
    return builder;
  },
}));
vi.mock("@/features/oauth-provider/oauth-provider.config", () => ({
  getOAuthHelpers: (env: {
    OAUTH_KV: { delete: (key: string) => Promise<void> };
  }) => ({
    revokeGrant: (grantId: string, ownerId: string) =>
      env.OAUTH_KV.delete(`grant:${ownerId}:${grantId}`),
  }),
}));

import {
  deleteOAuthConnectionFn,
  getOAuthConnectionsFn,
  renameOAuthClientFn,
} from "./api/oauth-clients.admin.api";
import * as OAuthClientService from "./service/oauth-client.service";

describe("OAuth connection self-revocation", () => {
  it("allows signed-in owners after demotion while keeping global client rename super-admin-only", () => {
    expect(
      (deleteOAuthConnectionFn as unknown as { guards: unknown[] }).guards,
    ).toEqual([guards.auth]);
    expect(
      (getOAuthConnectionsFn as unknown as { guards: unknown[] }).guards,
    ).toEqual([guards.auth]);
    expect(
      (renameOAuthClientFn as unknown as { guards: unknown[] }).guards,
    ).toEqual([guards.superAdmin]);
  });
  it("reaches OAuth revocation with the session owner, never a caller-supplied owner's ID", async () => {
    const values = new Map<string, string>([
      [
        "grant:owner-a:grant-a",
        JSON.stringify({
          id: "grant-a",
          userId: "owner-a",
          clientId: "client",
          scope: ["posts:read"],
          createdAt: 1,
        }),
      ],
      [
        "grant:owner-b:grant-b",
        JSON.stringify({
          id: "grant-b",
          userId: "owner-b",
          clientId: "client",
          scope: ["posts:read"],
          createdAt: 1,
        }),
      ],
    ]);
    const storage = {
      get: async (key: string, options?: { type?: string } | string) => {
        const value = values.get(key);
        if (!value) return null;
        return options === "json" ||
          (typeof options === "object" && options?.type === "json")
          ? JSON.parse(value)
          : value;
      },
      delete: async (key: string) => {
        values.delete(key);
      },
      list: async ({ prefix = "" } = {}) => ({
        keys: [...values.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((name) => ({ name })),
        list_complete: true,
      }),
      put: async (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const context = {
      env: { OAUTH_KV: storage },
      session: { user: { id: "owner-a", role: null } },
    } as unknown as AuthContext;
    await OAuthClientService.deleteOAuthConnection(context, "grant-b");
    expect(values.has("grant:owner-b:grant-b")).toBe(true);
    expect(values.has("grant:owner-a:grant-a")).toBe(true);
    await OAuthClientService.deleteOAuthConnection(context, "grant-a");
    expect(values.has("grant:owner-a:grant-a")).toBe(false);
    expect(values.has("grant:owner-b:grant-b")).toBe(true);
  });
});

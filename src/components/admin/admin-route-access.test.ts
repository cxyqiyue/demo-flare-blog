import { describe, expect, it } from "vitest";
import { getAdminRouteAccess } from "./admin-route-access";

const member = { role: "user", isSuperAdmin: false };

describe("admin route access", () => {
  it.each([
    "/admin",
    "/admin/posts",
    "/admin/categories",
    "/admin/connections",
    "/admin/connections/",
  ])("requires a session for %s", (pathname) => {
    expect(getAdminRouteAccess(null, pathname)).toBe("login");
  });

  it.each([
    "/admin/connections",
    "/admin/connections/",
    "/admin/connections///",
  ])("allows a demoted account to revoke its own connection at %s", (pathname) => {
    expect(getAdminRouteAccess(member, pathname)).toBe("allow");
  });

  it.each([
    "/admin",
    "/admin/posts",
    "/admin/settings",
    "/admin/categories",
    "/admin/categories/",
    "/admin/agent-guide",
    "/admin/agent-guide/",
    "/admin/connections-other",
    "/admin/connections/new",
    "/admin/connections%2F",
    "/admin//connections",
    "/admin/Connections",
    "/other/admin/connections",
  ])("does not broaden the member exception to %s", (pathname) => {
    expect(getAdminRouteAccess(member, pathname)).toBe("home");
  });

  it.each([
    { role: "admin" },
    { role: "user", isSuperAdmin: true },
  ])("preserves administrator access for %j", (user) => {
    expect(getAdminRouteAccess(user, "/admin/settings")).toBe("allow");
  });
});

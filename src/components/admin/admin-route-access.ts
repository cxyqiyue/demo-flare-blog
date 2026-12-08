export type AdminRouteAccess = "allow" | "login" | "home";

/**
 * Signed-in former owners can recover/revoke only their own Agent connections.
 * Keep the exception exact: the guide and other admin pages are not recovery routes.
 * Connection APIs still enforce live, unbanned sessions and ownership server-side.
 */
export function getAdminRouteAccess(
  user: { role?: string | null; isSuperAdmin?: boolean } | null | undefined,
  pathname: string,
): AdminRouteAccess {
  if (!user) return "login";
  if (user.role === "admin" || user.isSuperAdmin === true) return "allow";
  return pathname.replace(/\/+$/, "") === "/admin/connections"
    ? "allow"
    : "home";
}

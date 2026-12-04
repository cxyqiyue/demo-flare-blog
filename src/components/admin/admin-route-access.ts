export type AdminRouteAccess = "allow" | "login" | "home";

/** A demoted account must retain access to revoke its own Agent connections. */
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

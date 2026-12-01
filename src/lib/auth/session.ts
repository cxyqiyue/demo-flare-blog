import type { getAuth } from "./auth.server";

type Auth = ReturnType<typeof getAuth>;

/** Resolve the current database session so role changes and bans apply immediately. */
export async function getActiveSession(auth: Auth, headers: Headers) {
  const session = await auth.api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
  if (!session) return null;

  const banExpiresAt = session.user.banExpires?.getTime() ?? null;
  const isCurrentlyBanned =
    session.user.banned === true &&
    (banExpiresAt === null || banExpiresAt > Date.now());
  return isCurrentlyBanned ? null : session;
}

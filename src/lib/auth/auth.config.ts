import type { BetterAuthOptions } from "better-auth";
import { admin } from "better-auth/plugins";

export function createAuthConfig() {
  return {
    emailAndPassword: {
      enabled: true,
    },
    session: {
      storeSessionInDatabase: true,
      cookieCache: {
        // Native self-service endpoints must also observe revocation and bans.
        enabled: false,
        maxAge: 5 * 60,
      },
    },
    // Keep ban/session schema and hooks; all user administration goes through
    // application APIs with ADMIN_EMAIL protection and explicit role checks.
    plugins: [{ ...admin(), endpoints: {} }],
  } satisfies BetterAuthOptions;
}

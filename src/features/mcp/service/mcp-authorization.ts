import { eq } from "drizzle-orm";
import { getOAuthHelpers } from "@/features/oauth-provider/oauth-provider.config";
import { createOAuthPrincipalFromProps } from "@/features/oauth-provider/service/oauth-provider.service";
import { isAdmin } from "@/lib/auth/access";
import { user } from "@/lib/db/schema";

/** Read effective scopes from the verified access token, never from grant props. */
export async function resolveMcpAuthorization(
  context: DbContext,
  request: Request,
) {
  const match = /^Bearer\s+(\S+)$/i.exec(
    request.headers.get("authorization") ?? "",
  );
  if (!match) return null;
  const token = await getOAuthHelpers(context.env).unwrapToken(match[1]);
  if (!token || token.expiresAt <= Math.floor(Date.now() / 1000)) return null;

  const actor = await context.db.query.user.findFirst({
    where: eq(user.id, token.userId),
  });
  if (!actor || !isAdmin(actor, context.env)) return null;
  const banExpiresAt =
    actor.banExpires === null ? null : new Date(actor.banExpires).getTime();
  if (actor.banned && (banExpiresAt === null || banExpiresAt > Date.now()))
    return null;

  const issuedAt = new Date(token.createdAt * 1000);
  const session: Session = {
    user: {
      ...actor,
      role: actor.role ?? "user",
      banned: actor.banned ?? false,
      banExpires: actor.banExpires === null ? null : new Date(actor.banExpires),
    },
    session: {
      id: `oauth:${token.id}`,
      token: "",
      userId: actor.id,
      createdAt: issuedAt,
      updatedAt: issuedAt,
      expiresAt: new Date(token.expiresAt * 1000),
      ipAddress: null,
      userAgent: null,
      impersonatedBy: null,
    },
  };
  return {
    session,
    principal: createOAuthPrincipalFromProps({
      clientId: token.grant.clientId,
      subject: token.userId,
      scopes: token.scope,
    }),
  };
}

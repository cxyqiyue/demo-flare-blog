import * as AuthRepo from "@/features/auth/data/auth.data";
import * as ConfigService from "@/features/config/service/config.service";
import { rewritePostMediaUrls } from "@/features/media/service/post-media-access.service";
import { isSuperAdmin } from "@/lib/auth/access";

export type EnrichedSessionUser = Session["user"] & { isSuperAdmin: boolean };
export type EnrichedSession = Omit<Session, "user"> & {
  user: EnrichedSessionUser;
};

export async function rewriteSessionAvatarResponse(
  context: DbContext,
  response: Response,
) {
  if (response.status !== 200) return response;
  const session = (await response.clone().json()) as {
    user?: { image?: unknown };
  } | null;
  if (typeof session?.user?.image !== "string" || !session.user.image)
    return response;
  const image = await rewritePostMediaUrls(context, session.user.image);
  if (image === session.user.image) return response;
  session.user.image = image;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(session), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function getSession(
  context: SessionContext,
): Promise<EnrichedSession | null> {
  const session = context.session;
  if (!session) return null;

  return {
    ...session,
    user: {
      ...session.user,
      image: await rewritePostMediaUrls(context, session.user.image),
      isSuperAdmin: isSuperAdmin(session.user, context.env),
    },
  };
}

export async function userHasPassword(context: AuthContext) {
  return await AuthRepo.userHasPassword(context.db, context.session.user.id);
}

export async function getIsEmailConfigured(
  context: DbContext & { executionCtx: ExecutionContext },
) {
  const config = await ConfigService.getSystemConfig(context);
  return !!(
    config?.email?.host &&
    config.email.username &&
    config.email.password &&
    config.email.senderAddress
  );
}

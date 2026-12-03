import type { ReplyNotificationAccess } from "@/features/notification/notification.schema";
import * as PostRepo from "@/features/posts/data/posts.data";
import {
  canReadPost,
  createViewerAccess,
} from "@/features/posts/services/post-access.service";
import * as UserRepo from "@/features/users/data/users.data";

/**
 * Read the current published gate and account again, including after queue delay.
 * Email recipients have no request cookie, so no password-unlock grant is assumed.
 */
export async function canDeliverReplyNotification(
  context: { db: DB; env: Env },
  access: ReplyNotificationAccess | undefined,
  recipientEmail: string,
): Promise<boolean> {
  if (!access) return false;
  if (access.kind === "non_post") return true;
  if (access.kind !== "post") return false;

  const [post, recipient] = await Promise.all([
    PostRepo.findPostGateById(context.db, access.postId),
    UserRepo.getUserById(context.db, access.recipientUserId),
  ]);
  if (!post || !recipient?.email) return false;
  if (
    recipient.email.trim().toLowerCase() !== recipientEmail.trim().toLowerCase()
  )
    return false;

  return canReadPost(
    context.env,
    post,
    createViewerAccess(context.env, recipient),
  );
}

/** Generic webhook endpoints have no recipient identity or password grant. */
export async function canDeliverPublicReplyNotification(
  context: { db: DB; env: Env },
  access: ReplyNotificationAccess | undefined,
): Promise<boolean> {
  if (!access) return false;
  if (access.kind === "non_post") return true;
  if (access.kind !== "post") return false;
  const post = await PostRepo.findPostGateById(context.db, access.postId);
  return post?.visibility === "public";
}

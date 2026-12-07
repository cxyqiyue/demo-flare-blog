import type { JSONContent } from "@tiptap/core";
import * as CommentRepo from "@/features/comments/data/comments.data";
import { generateUnsubscribeToken } from "@/features/email/email.utils";
import type { ReplyNotificationAccess } from "@/features/notification/notification.schema";
import { publishNotificationEvent } from "@/features/notification/service/notification.publisher";
import { canDeliverReplyNotification } from "@/features/notification/service/reply-notification-access";
import { convertToPlainText } from "@/features/posts/utils/content";
import { serverEnv } from "@/lib/env/server.env";

interface SendReplyNotificationParams {
  comment: {
    id: number;
    rootId: number | null;
    replyToCommentId: number | null;
    userId: string | null;
    content: JSONContent | null;
  };
  target:
    | {
        kind: "post";
        postId: number;
        slug: string;
        title: string;
      }
    | {
        kind: "moment";
        title: string;
        momentId: number;
      }
    | {
        kind: "about";
        title: string;
      };
  skipNotifyUserId?: string;
  /** Durable workflow steps retry transient failures; direct callers stay best-effort. */
  retryOnFailure?: boolean;
}

export async function sendReplyNotification(
  context: DbContext & { executionCtx: ExecutionContext },
  params: SendReplyNotificationParams,
): Promise<void> {
  const { comment, target } = params;

  if (!comment.replyToCommentId) return;

  // Get the author of the comment being replied to
  const replyToAuthor = await CommentRepo.getCommentAuthorWithEmail(
    context.db,
    comment.replyToCommentId,
  );

  if (!replyToAuthor || !replyToAuthor.email) {
    console.log(
      JSON.stringify({
        message: "reply notification skipped, author not found or no email",
        replyToCommentId: comment.replyToCommentId,
      }),
    );
    return;
  }

  // Don't notify if replying to own comment
  if (comment.userId && replyToAuthor.id === comment.userId) {
    console.log(
      JSON.stringify({ message: "reply notification skipped, self-reply" }),
    );
    return;
  }

  // Don't notify if the moderator is the reply-to author (they already read the comment)
  if (params.skipNotifyUserId && replyToAuthor.id === params.skipNotifyUserId) {
    console.log(
      JSON.stringify({
        message: "reply notification skipped, moderator is reply-to author",
      }),
    );
    return;
  }

  const replyNotificationAccess: ReplyNotificationAccess =
    target.kind === "post"
      ? {
          kind: "post",
          postId: target.postId,
          recipientUserId: replyToAuthor.id,
        }
      : { kind: "non_post", recipientUserId: replyToAuthor.id };
  try {
    if (
      !(await canDeliverReplyNotification(
        context,
        replyNotificationAccess,
        replyToAuthor.email,
      ))
    ) {
      console.log(
        JSON.stringify({
          message: "reply notification skipped",
          reason: "target_not_readable",
        }),
      );
      return;
    }
  } catch {
    console.error(
      JSON.stringify({
        message: "reply notification skipped",
        reason: "access_check_failed",
      }),
    );
    if (params.retryOnFailure) {
      throw new Error("Reply notification access check failed");
    }
    return;
  }

  // Get replier info
  const replier = await CommentRepo.getCommentAuthorWithEmail(
    context.db,
    comment.id,
  );
  const replierName = replier?.name ?? "有人";
  const replyPreview = convertToPlainText(comment.content).slice(0, 100);

  const { DOMAIN, BETTER_AUTH_SECRET } = serverEnv(context.env);
  const unsubscribeType = "reply_notification" as const;
  const token = await generateUnsubscribeToken(
    BETTER_AUTH_SECRET,
    replyToAuthor.id,
    unsubscribeType,
  );
  const unsubscribeUrl = `https://${DOMAIN}/unsubscribe?userId=${replyToAuthor.id}&type=${unsubscribeType}&token=${token}`;

  // Build URL with comment anchor and query params for direct navigation
  const rootId = comment.rootId ?? comment.id;
  const commentUrl =
    target.kind === "post"
      ? `https://${DOMAIN}/post/${encodeURIComponent(target.slug)}?highlightCommentId=${comment.id}&rootId=${rootId}#comment-${comment.id}`
      : target.kind === "about"
        ? `https://${DOMAIN}/about?highlightCommentId=${comment.id}&rootId=${rootId}#comment-${comment.id}`
        : `https://${DOMAIN}/moments?momentId=${target.momentId}&highlightCommentId=${comment.id}&rootId=${rootId}#comment-${comment.id}`;

  try {
    await publishNotificationEvent(
      { db: context.db, env: context.env, executionCtx: context.executionCtx },
      {
        type:
          replyToAuthor.role === "admin"
            ? "comment.reply_to_admin_published"
            : "comment.reply_to_user_published",
        data: {
          to: replyToAuthor.email,
          commentId: comment.id,
          postTitle: target.title,
          replierName,
          replyPreview: `${replyPreview}${replyPreview.length >= 100 ? "..." : ""}`,
          commentUrl,
          unsubscribeUrl,
          replyNotificationAccess,
        },
      },
    );

    console.log(
      JSON.stringify({
        message: "reply notification queued",
        commentId: comment.id,
      }),
    );
  } catch {
    console.error(
      JSON.stringify({
        message: "reply notification queue failed",
        commentId: comment.id,
        reason: "queue_failed",
      }),
    );
    if (params.retryOnFailure) {
      // Fanout may already have accepted another channel. Retrying this step is
      // intentionally at-least-once, not an exactly-once delivery guarantee.
      throw new Error("Reply notification queue failed");
    }
  }
}

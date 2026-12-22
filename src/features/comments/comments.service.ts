import type { JSONContent } from "@tiptap/react";
import { findAboutArticleById } from "@/features/about/data/about-article.data";
import type {
  CreateCommentInput,
  DeleteCommentInput,
  GetAllCommentsInput,
  GetCommentsByTargetInput,
  GetMyCommentsInput,
  ModerateCommentInput,
  StartCommentModerationInput,
} from "@/features/comments/comments.schema";
import type { CommentTarget } from "@/features/comments/data/comments.data";
import * as CommentRepo from "@/features/comments/data/comments.data";
import { isCommentVisibleToViewer } from "@/features/comments/data/helper";
import { sanitizeCommentContent } from "@/features/comments/utils/comment-content";
import { sendReplyNotification } from "@/features/comments/workflows/helpers";
import { rewritePostMediaUrls } from "@/features/media/service/post-media-access.service";
import * as MomentRepo from "@/features/moments/data/moments.data";
import { publishNotificationEvent } from "@/features/notification/service/notification.publisher";
import * as PostRepo from "@/features/posts/data/posts.data";
import {
  canReadPost,
  createViewerAccess,
  type ViewerAccess,
} from "@/features/posts/services/post-access.service";
import { convertToPlainText } from "@/features/posts/utils/content";
import { isSuperAdmin } from "@/lib/auth/access";
import { serverEnv } from "@/lib/env/server.env";
import { err, ok } from "@/lib/errors";
import { normalizeRawMarkdownContent } from "@/lib/markdown/raw-markdown";
import { m } from "@/paraglide/messages";

// 存量「原文 Markdown」评论兜底：内容读出时转为富文本 JSON。
async function normalizeCommentContent<T extends { content: unknown }>(
  item: T,
): Promise<T> {
  const converted = await normalizeRawMarkdownContent(
    item.content as JSONContent | null,
  );
  return { ...item, content: sanitizeCommentContent(converted) };
}

async function normalizePublicComment<
  T extends {
    content: unknown;
    status: string;
    userId: string | null;
    aiReason: string | null;
    user: unknown;
  },
>(item: T): Promise<T> {
  if (item.status !== "deleted") return normalizeCommentContent(item);
  return {
    ...item,
    content: { type: "doc", content: [] },
    userId: null,
    user: null,
    aiReason: null,
    ...("replyTo" in item ? { replyTo: null } : {}),
  };
}

function resolveTarget(data: {
  postId?: number;
  momentId?: number;
  aboutArticleId?: number;
}): CommentTarget {
  if (data.aboutArticleId) {
    return { aboutArticleId: data.aboutArticleId };
  }
  if (data.momentId) {
    return { momentId: data.momentId };
  }
  return { postId: data.postId ?? 0 };
}

type CommentViewerContext = DbContext & {
  viewer?: ViewerAccess;
  session?: AuthContext["session"] | null;
};

async function canReadCommentTarget(
  context: CommentViewerContext,
  target: CommentTarget,
): Promise<boolean> {
  if (!("postId" in target)) return true;

  const post = await PostRepo.findPostGateById(context.db, target.postId);
  if (!post) return false;

  const viewer =
    context.viewer ??
    createViewerAccess(context.env, context.session?.user, undefined);
  return canReadPost(context.env, post, viewer);
}

async function getTargetContext(
  context: DbContext & { executionCtx: ExecutionContext },
  comment: {
    id: number;
    rootId: number | null;
    postId: number | null;
    momentId: number | null;
    aboutArticleId: number | null;
  },
) {
  if (comment.postId != null) {
    const post = await PostRepo.findPublishedSnapshotById(
      context.db,
      comment.postId,
    );
    if (post) {
      return {
        kind: "post" as const,
        title: post.title,
        commentUrl: `https://${serverEnv(context.env).DOMAIN}/post/${encodeURIComponent(post.slug)}?highlightCommentId=${comment.id}&rootId=${comment.rootId ?? comment.id}#comment-${comment.id}`,
        post: { id: post.id, slug: post.slug, title: post.title },
      };
    }
  }
  if (comment.momentId != null) {
    const moment = await MomentRepo.findMomentById(
      context.db,
      comment.momentId,
    );
    if (moment) {
      return {
        kind: "moment" as const,
        momentId: moment.id,
        title: m.comments_moment_notification_title(),
        commentUrl: `https://${serverEnv(context.env).DOMAIN}/moments?momentId=${comment.momentId}&highlightCommentId=${comment.id}&rootId=${comment.rootId ?? comment.id}#comment-${comment.id}`,
      };
    }
  }
  if (comment.aboutArticleId != null) {
    const about = await findAboutArticleById(
      context.db,
      comment.aboutArticleId,
    );
    if (about) {
      return {
        kind: "about" as const,
        title: about.title,
        commentUrl: `https://${serverEnv(context.env).DOMAIN}/about?highlightCommentId=${comment.id}&rootId=${comment.rootId ?? comment.id}#comment-${comment.id}`,
      };
    }
  }
  return null;
}

async function sendCommentTargetNotification(
  context: AuthContext & { executionCtx: ExecutionContext },
  comment: {
    id: number;
    rootId: number | null;
    replyToCommentId: number | null;
    userId: string | null;
    content: unknown;
    postId: number | null;
    momentId: number | null;
    aboutArticleId: number | null;
  },
) {
  if (!comment.replyToCommentId) return;
  await sendReplyNotificationForTarget(context, comment);
}

async function sendReplyNotificationForTarget(
  context: DbContext & { executionCtx: ExecutionContext },
  comment: {
    id: number;
    rootId: number | null;
    replyToCommentId: number | null;
    userId: string | null;
    content: unknown;
    postId: number | null;
    momentId: number | null;
    aboutArticleId: number | null;
  },
  moderatorUserId?: string,
) {
  const target = await getTargetContext(context, comment);
  if (!target) return;
  if (target.kind === "post") {
    await sendReplyNotification(context, {
      comment: {
        id: comment.id,
        rootId: comment.rootId,
        replyToCommentId: comment.replyToCommentId,
        userId: comment.userId,
        content: comment.content as Parameters<
          typeof sendReplyNotification
        >[1]["comment"]["content"],
      },
      target: {
        kind: "post",
        postId: target.post.id,
        slug: target.post.slug,
        title: target.post.title,
      },
      skipNotifyUserId: moderatorUserId,
    });
  } else if (target.kind === "moment") {
    await sendReplyNotification(context, {
      comment: {
        id: comment.id,
        rootId: comment.rootId,
        replyToCommentId: comment.replyToCommentId,
        userId: comment.userId,
        content: comment.content as Parameters<
          typeof sendReplyNotification
        >[1]["comment"]["content"],
      },
      target: {
        kind: "moment",
        title: target.title,
        momentId: target.momentId,
      },
      skipNotifyUserId: moderatorUserId,
    });
  } else if (target.kind === "about") {
    await sendReplyNotification(context, {
      comment: {
        id: comment.id,
        rootId: comment.rootId,
        replyToCommentId: comment.replyToCommentId,
        userId: comment.userId,
        content: comment.content as Parameters<
          typeof sendReplyNotification
        >[1]["comment"]["content"],
      },
      target: { kind: "about", title: target.title },
      skipNotifyUserId: moderatorUserId,
    });
  }
}

async function notifyAdminRootComment(
  context: AuthContext & { executionCtx: ExecutionContext },
  comment: {
    id: number;
    rootId: number | null;
    replyToCommentId: number | null;
    userId: string | null;
    content: unknown;
    postId: number | null;
    momentId: number | null;
    aboutArticleId: number | null;
  },
  content: unknown,
) {
  const target = await getTargetContext(context, comment);
  if (!target) return;
  const { ADMIN_EMAIL } = serverEnv(context.env);
  const commentPreview = convertToPlainText(content as never).slice(0, 100);
  const commenterName = context.session.user.name;
  await publishNotificationEvent(context, {
    type: "comment.admin_root_created",
    data: {
      commentId: comment.id,
      to: ADMIN_EMAIL,
      postTitle: target.title,
      commenterName,
      commentPreview: `${commentPreview}${commentPreview.length >= 100 ? "..." : ""}`,
      commentUrl: target.commentUrl,
    },
  });
}

// ============ Public Service Methods ============

export async function getRootCommentsByTarget(
  context: CommentViewerContext,
  data: GetCommentsByTargetInput & { viewerId?: string },
) {
  const target = resolveTarget(data);
  if (!(await canReadCommentTarget(context, target))) {
    return { items: [], total: 0 };
  }

  const [items, total] = await Promise.all([
    CommentRepo.getRootCommentsByTarget(context.db, target, {
      offset: data.offset,
      limit: data.limit,
      viewerId: data.viewerId,
      status: data.viewerId ? undefined : ["published", "deleted"],
    }),
    CommentRepo.getRootCommentsByTargetCount(context.db, target, {
      viewerId: data.viewerId,
      status: data.viewerId ? undefined : ["published", "deleted"],
    }),
  ]);

  // Get reply counts for each root comment
  const itemsWithReplyCount = await Promise.all(
    items.map(async (item) => {
      const replyCount = await CommentRepo.getReplyCountByRootId(
        context.db,
        target,
        item.id,
        {
          viewerId: data.viewerId,
          status: data.viewerId ? undefined : ["published", "deleted"],
        },
      );
      return { ...(await normalizePublicComment(item)), replyCount };
    }),
  );

  return rewritePostMediaUrls(context, { items: itemsWithReplyCount, total });
}

export async function getRepliesByRootId(
  context: CommentViewerContext,
  data: GetCommentsByTargetInput & {
    rootId: number;
    viewerId?: string;
  },
) {
  const target = resolveTarget(data);
  if (!(await canReadCommentTarget(context, target))) {
    return { items: [], total: 0 };
  }

  const [items, total] = await Promise.all([
    CommentRepo.getRepliesByRootId(context.db, target, data.rootId, {
      offset: data.offset,
      limit: data.limit,
      viewerId: data.viewerId,
      status: data.viewerId ? undefined : ["published", "deleted"],
    }),
    CommentRepo.getRepliesByRootIdCount(context.db, target, data.rootId, {
      viewerId: data.viewerId,
      status: data.viewerId ? undefined : ["published", "deleted"],
    }),
  ]);

  const normalizedItems = await Promise.all(
    items.map((item) => normalizePublicComment(item)),
  );

  return rewritePostMediaUrls(context, { items: normalizedItems, total });
}

// ============ Authed User Service Methods ============

export async function createComment(
  context: AuthContext & {
    executionCtx: ExecutionContext;
    viewer?: ViewerAccess;
  },
  data: CreateCommentInput,
) {
  // Validation: ensure exactly one target is provided
  const hasPost = typeof data.postId === "number";
  const hasMoment = typeof data.momentId === "number";
  const hasAbout = typeof data.aboutArticleId === "number";
  if ([hasPost, hasMoment, hasAbout].filter(Boolean).length !== 1) {
    return err({ reason: "INVALID_TARGET" });
  }
  const target: CommentTarget = hasAbout
    ? { aboutArticleId: data.aboutArticleId! }
    : hasMoment
      ? { momentId: data.momentId! }
      : { postId: data.postId! };
  const targetPostId = hasPost ? data.postId! : null;
  const targetMomentId = hasMoment ? data.momentId! : null;
  const targetAboutArticleId = hasAbout ? data.aboutArticleId! : null;

  // Authorize before looking up the thread or starting any write side effects.
  if (!(await canReadCommentTarget(context, target))) {
    return err({ reason: "POST_NOT_FOUND" });
  }

  // Validation: ensure 2-level structure
  let rootId: number | null = null;
  let replyToCommentId: number | null = null;

  if (data.rootId) {
    // Creating a reply - validate rootId exists and is a root comment
    const rootComment = await CommentRepo.findCommentById(
      context.db,
      data.rootId,
    );
    if (
      !rootComment ||
      !isCommentVisibleToViewer(rootComment, context.session.user.id)
    ) {
      return err({ reason: "ROOT_COMMENT_NOT_FOUND" });
    }
    if (rootComment.rootId !== null) {
      return err({ reason: "INVALID_ROOT_ID" });
    }
    if (
      rootComment.postId !== targetPostId ||
      rootComment.momentId !== targetMomentId ||
      rootComment.aboutArticleId !== targetAboutArticleId
    ) {
      return err({ reason: "ROOT_COMMENT_POST_MISMATCH" });
    }
    rootId = data.rootId;

    // If replyToCommentId is provided, validate it belongs to the same root
    if (data.replyToCommentId) {
      const replyToComment = await CommentRepo.findCommentById(
        context.db,
        data.replyToCommentId,
      );
      if (
        !replyToComment ||
        !isCommentVisibleToViewer(replyToComment, context.session.user.id)
      ) {
        return err({ reason: "REPLY_TO_COMMENT_NOT_FOUND" });
      }
      // replyToComment must be either the root or a reply under the same root
      const actualRootId = replyToComment.rootId ?? replyToComment.id;
      if (
        actualRootId !== rootId ||
        replyToComment.postId !== targetPostId ||
        replyToComment.momentId !== targetMomentId ||
        replyToComment.aboutArticleId !== targetAboutArticleId
      ) {
        return err({ reason: "REPLY_TO_COMMENT_ROOT_MISMATCH" });
      }
      replyToCommentId = data.replyToCommentId;
    } else {
      // If no replyToCommentId, default to replying to the root
      replyToCommentId = rootId;
    }
  } else {
    // Creating a root comment - ensure no replyToCommentId
    if (data.replyToCommentId) {
      return err({ reason: "ROOT_COMMENT_CANNOT_HAVE_REPLY_TO" });
    }
  }

  const isAdmin = context.session.user.role === "admin";
  const { content } = await normalizeCommentContent({ content: data.content });

  const comment = await CommentRepo.insertComment(context.db, {
    ...target,
    content,
    rootId,
    replyToCommentId,
    userId: context.session.user.id,
    // Admin comments are published immediately, others go through moderation
    status: isAdmin ? "published" : "verifying",
  });

  // Trigger AI moderation workflow only for non-admin users
  if (!isAdmin) {
    await startCommentModerationWorkflow(context, { commentId: comment.id });
  }

  // Send reply notification for admin replies (non-admin replies get notified via moderation workflow)
  if (isAdmin && replyToCommentId) {
    await sendCommentTargetNotification(context, comment);
  }

  // Notify admin about new root comments from non-admin users only
  // - Skip if admin is commenting (no need to notify yourself)
  // - Skip if it's a reply (only root comments trigger admin notification)
  const isRootComment = rootId === null;
  if (!isAdmin && isRootComment) {
    await notifyAdminRootComment(context, comment, content);
  }

  return ok(comment);
}

export async function deleteComment(
  context: AuthContext & { viewer?: ViewerAccess },
  data: DeleteCommentInput,
) {
  const comment = await CommentRepo.findCommentById(context.db, data.id);

  if (!comment) {
    return err({ reason: "COMMENT_NOT_FOUND" });
  }

  // A Comment never grants access to its current parent Post.
  if (
    comment.postId != null &&
    !(await canReadCommentTarget(context, { postId: comment.postId }))
  ) {
    return err({ reason: "PERMISSION_DENIED" });
  }
  const moderator = isSuperAdmin(context.session.user, context.env);
  if (comment.userId !== context.session.user.id && !moderator) {
    return err({ reason: "PERMISSION_DENIED" });
  }

  // Soft delete by setting status to deleted
  await CommentRepo.updateComment(context.db, data.id, {
    status: "deleted",
  });

  return ok({ success: true });
}

export async function getMyComments(
  context: AuthContext,
  data: GetMyCommentsInput,
) {
  const items = await CommentRepo.getCommentsByUserId(
    context.db,
    context.session.user.id,
    {
      offset: data.offset,
      limit: data.limit,
      status: data.status,
    },
  );
  return await Promise.all(items.map((item) => normalizeCommentContent(item)));
}

// ============ Admin Service Methods ============

export async function getAllComments(
  context: DbContext & { session?: AuthContext["session"] | null },
  data: GetAllCommentsInput,
) {
  // Match Post management ownership; sessionless internal/MCP callers retain full access.
  const postAuthorId =
    context.session && !isSuperAdmin(context.session.user, context.env)
      ? context.session.user.id
      : undefined;
  const [itemsRaw, total] = await Promise.all([
    CommentRepo.getAllComments(context.db, {
      offset: data.offset,
      limit: data.limit,
      status: data.status,
      postId: data.postId,
      momentId: data.momentId,
      aboutArticleId: data.aboutArticleId,
      userId: data.userId,
      userName: data.userName,
      postAuthorId,
    }),
    CommentRepo.getAllCommentsCount(context.db, {
      status: data.status,
      postId: data.postId,
      momentId: data.momentId,
      aboutArticleId: data.aboutArticleId,
      userId: data.userId,
      userName: data.userName,
      postAuthorId,
    }),
  ]);

  const items = await Promise.all(
    itemsRaw.map((item) => normalizeCommentContent(item)),
  );

  return { items, total };
}

export async function moderateComment(
  context: DbContext & { executionCtx: ExecutionContext },
  data: ModerateCommentInput,
  moderatorUserId?: string,
) {
  const comment = await CommentRepo.findCommentById(context.db, data.id);

  if (!comment) {
    return err({ reason: "COMMENT_NOT_FOUND" });
  }

  const updatedComment = await CommentRepo.updateComment(
    context.db,
    data.id,
    { status: data.status },
    comment.status,
  );

  if (!updatedComment) {
    // A concurrent moderation or deletion won. Return its current state without
    // publishing a notification for a transition this request did not make.
    const currentComment = await CommentRepo.findCommentById(
      context.db,
      data.id,
    );
    return currentComment
      ? ok(currentComment)
      : err({ reason: "COMMENT_NOT_FOUND" });
  }

  // Only the compare-and-set winner can notify for this approval transition.
  if (
    data.status === "published" &&
    comment.status !== "published" &&
    updatedComment.replyToCommentId
  ) {
    await sendReplyNotificationForTarget(
      context,
      updatedComment,
      moderatorUserId,
    );
  }

  return ok(updatedComment);
}

export async function adminDeleteComment(
  context: DbContext,
  data: DeleteCommentInput,
) {
  const comment = await CommentRepo.findCommentById(context.db, data.id);

  if (!comment) {
    return err({ reason: "COMMENT_NOT_FOUND" });
  }

  // Hard delete for admin
  await CommentRepo.deleteComment(context.db, data.id);

  return ok({ success: true });
}

// ============ Workflow Methods ============

export async function startCommentModerationWorkflow(
  context: DbContext,
  data: StartCommentModerationInput,
) {
  await context.env.COMMENT_MODERATION_WORKFLOW.create({
    params: {
      commentId: data.commentId,
    },
  });
}

export async function findCommentById(context: DbContext, commentId: number) {
  return await CommentRepo.findCommentById(context.db, commentId);
}

export async function updateCommentStatus(
  context: DbContext,
  commentId: number,
  status: "published" | "pending" | "deleted" | "blocked",
  aiReason?: string,
) {
  // Automated moderation must never overwrite a user's deletion or an admin's
  // decision made while the AI request was in flight.
  return await CommentRepo.updateComment(
    context.db,
    commentId,
    { status, aiReason },
    "verifying",
  );
}

export async function getUserCommentStats(context: DbContext, userId: string) {
  return await CommentRepo.getUserCommentStats(context.db, userId);
}

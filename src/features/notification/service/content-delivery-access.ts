import { eq } from "drizzle-orm";
import type {
  CommentDeliveryAccess,
  ContentDeliveryAccess,
  NotificationEvent,
} from "@/features/notification/notification.schema";
import { projectPublicPost } from "@/features/posts/data/public-snapshot";
import {
  canReadPost,
  createViewerAccess,
} from "@/features/posts/services/post-access.service";
import { isPublishDateDue } from "@/features/posts/utils/date";
import {
  AboutArticleTable,
  type Comment,
  CommentsTable,
  MomentsTable,
  PostsTable,
  user,
} from "@/lib/db/schema";
import { serverEnv } from "@/lib/env/server.env";

type Target = {
  postId?: number | null;
  momentId?: number | null;
  aboutArticleId?: number | null;
};
type DeliveryOptions = {
  publicOnly: boolean;
  recipientUserId?: string;
  recipientEmail?: string;
};

export async function deliveryHash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function readContent(db: DB, target: Target) {
  if (
    [target.postId, target.momentId, target.aboutArticleId].filter(
      (id) => id != null,
    ).length !== 1
  )
    return null;
  if (target.postId != null) {
    const raw = await db.query.PostsTable.findFirst({
      where: eq(PostsTable.id, target.postId),
    });
    const post = raw ? projectPublicPost(raw) : null;
    if (
      !post ||
      post.status !== "published" ||
      post.publicContentJson == null ||
      !isPublishDateDue(post.publishedAt)
    )
      return null;
    return {
      access: {
        kind: "post" as const,
        postId: post.id,
        publicationGeneration: post.publicationGeneration,
        contentHash: await deliveryHash({
          title: post.title,
          slug: post.slug,
          content: post.publicContentJson,
          publishedAt: post.publishedAt,
          authorId: post.authorId,
        }),
      },
      title: post.title,
      post,
    };
  }
  if (target.momentId != null) {
    const moment = await db.query.MomentsTable.findFirst({
      where: eq(MomentsTable.id, target.momentId),
    });
    if (!moment) return null;
    return {
      post: null,
      access: {
        kind: "moment" as const,
        momentId: moment.id,
        contentHash: await deliveryHash({
          content: moment.content,
          images: moment.images,
          videoUrl: moment.videoUrl,
        }),
      },
    };
  }
  if (target.aboutArticleId != null) {
    const about = await db.query.AboutArticleTable.findFirst({
      where: eq(AboutArticleTable.id, target.aboutArticleId),
    });
    if (!about) return null;
    return {
      post: null,
      access: {
        kind: "about" as const,
        aboutArticleId: about.id,
        contentHash: await deliveryHash({
          title: about.title,
          markdown: about.markdown,
        }),
      },
      title: about.title,
    };
  }
  return null;
}

/** Capture the public snapshot, never the independently editable Post body. */
export async function captureContentDeliveryAccess(
  db: DB,
  target: Target,
): Promise<ContentDeliveryAccess | null> {
  return (await readContent(db, target))?.access ?? null;
}

function targetOf(access: ContentDeliveryAccess): Target {
  switch (access.kind) {
    case "post":
      return { postId: access.postId };
    case "moment":
      return { momentId: access.momentId };
    case "about":
      return { aboutArticleId: access.aboutArticleId };
  }
}

export async function canDeliverContent(
  context: DbContext,
  access: ContentDeliveryAccess | undefined,
  options: DeliveryOptions,
): Promise<boolean> {
  if (!access) return false;
  const current = await readContent(context.db, targetOf(access));
  if (
    !current ||
    current.access.kind !== access.kind ||
    current.access.contentHash !== access.contentHash
  )
    return false;
  if (
    access.kind === "post" &&
    (current.access.kind !== "post" ||
      current.access.publicationGeneration !== access.publicationGeneration)
  )
    return false;
  if (options.publicOnly)
    return current.post === null || current.post.visibility === "public";
  if (!options.recipientEmail) return false;
  if (!options.recipientUserId) {
    // Administrative previews go only to the currently configured super-admin.
    return (
      options.recipientEmail.trim().toLowerCase() ===
      serverEnv(context.env).ADMIN_EMAIL.trim().toLowerCase()
    );
  }
  const recipient = await context.db.query.user.findFirst({
    where: eq(user.id, options.recipientUserId),
  });
  if (
    !recipient ||
    recipient.email.trim().toLowerCase() !==
      options.recipientEmail.trim().toLowerCase() ||
    recipient.banned ||
    (recipient.banExpires && recipient.banExpires > new Date())
  )
    return false;
  return (
    current.post === null ||
    canReadPost(
      context.env,
      current.post,
      createViewerAccess(context.env, recipient),
    )
  );
}

async function commentHash(comment: Comment) {
  return deliveryHash({
    content: comment.content,
    userId: comment.userId,
    rootId: comment.rootId,
    replyToCommentId: comment.replyToCommentId,
    postId: comment.postId,
    momentId: comment.momentId,
    aboutArticleId: comment.aboutArticleId,
    status: comment.status,
  });
}

function sameTarget(a: Target, b: Target) {
  return (
    a.postId === b.postId &&
    a.momentId === b.momentId &&
    a.aboutArticleId === b.aboutArticleId
  );
}

async function captureThread(
  db: DB,
  comment: Comment,
): Promise<CommentDeliveryAccess["thread"] | null> {
  if (!comment.rootId || !comment.replyToCommentId) return null;
  const [root, parent] = await Promise.all([
    db.query.CommentsTable.findFirst({
      where: eq(CommentsTable.id, comment.rootId),
    }),
    db.query.CommentsTable.findFirst({
      where: eq(CommentsTable.id, comment.replyToCommentId),
    }),
  ]);
  if (
    !root ||
    !parent ||
    root.rootId !== null ||
    root.status !== "published" ||
    parent.status !== "published" ||
    !parent.userId ||
    !sameTarget(comment, root) ||
    !sameTarget(comment, parent) ||
    (parent.rootId ?? parent.id) !== root.id
  )
    return null;
  return {
    rootId: root.id,
    parentId: parent.id,
    rootHash: await commentHash(root),
    parentHash: await commentHash(parent),
    recipientUserId: parent.userId,
  };
}

export async function captureCommentDeliveryAccess(
  context: DbContext,
  event: NotificationEvent,
): Promise<CommentDeliveryAccess | null> {
  if (!("commentId" in event.data) || !event.data.commentId) return null;
  const comment = await context.db.query.CommentsTable.findFirst({
    where: eq(CommentsTable.id, event.data.commentId),
  });
  if (!comment || comment.status === "deleted") return null;
  const current = await readContent(context.db, comment);
  if (!current || !("postTitle" in event.data)) return null;
  if ("title" in current && current.title !== event.data.postTitle) return null;
  if (
    event.type === "comment.admin_root_created" &&
    (comment.rootId !== null || comment.replyToCommentId !== null)
  )
    return null;
  if (
    event.type === "comment.admin_pending_review" &&
    comment.status !== "pending"
  )
    return null;
  if (event.type === "comment.admin_blocked" && comment.status !== "blocked")
    return null;
  const reply =
    event.type === "comment.reply_to_admin_published" ||
    event.type === "comment.reply_to_user_published";
  const thread =
    comment.rootId != null
      ? await captureThread(context.db, comment)
      : undefined;
  if (comment.rootId != null && !thread) return null;
  if (reply) {
    const recipient = event.data.replyNotificationAccess;
    if (
      comment.status !== "published" ||
      !thread ||
      !recipient ||
      recipient.recipientUserId !== thread.recipientUserId
    )
      return null;
    if (
      current.access.kind === "post"
        ? recipient.kind !== "post" ||
          recipient.postId !== current.access.postId
        : recipient.kind !== "non_post"
    )
      return null;
  }
  return {
    commentId: comment.id,
    commentHash: await commentHash(comment),
    target: current.access,
    ...(thread ? { thread } : {}),
  };
}

export async function canDeliverComment(
  context: DbContext,
  access: CommentDeliveryAccess | undefined,
  options: DeliveryOptions,
): Promise<boolean> {
  if (!access) return false;
  const comment = await context.db.query.CommentsTable.findFirst({
    where: eq(CommentsTable.id, access.commentId),
  });
  if (
    !comment ||
    comment.status === "deleted" ||
    (await commentHash(comment)) !== access.commentHash
  )
    return false;
  const actual = await captureContentDeliveryAccess(context.db, comment);
  if (!actual || JSON.stringify(actual) !== JSON.stringify(access.target))
    return false;
  if (comment.rootId != null) {
    const thread = await captureThread(context.db, comment);
    if (!thread || JSON.stringify(thread) !== JSON.stringify(access.thread))
      return false;
    if (
      options.recipientUserId &&
      options.recipientUserId !== thread.recipientUserId
    )
      return false;
  } else if (access.thread || options.recipientUserId) return false;
  return canDeliverContent(context, access.target, options);
}

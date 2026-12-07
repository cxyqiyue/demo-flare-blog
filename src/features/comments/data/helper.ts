import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import type { CommentStatus } from "@/lib/db/schema";
import { CommentsTable } from "@/lib/db/schema";

type CommentVisibilityColumns = {
  status: AnySQLiteColumn;
  userId: AnySQLiteColumn;
};

/** Public readers, including admins, see only published/tombstoned or their own review-state Comments. */
export function buildPublicCommentVisibility(
  viewerId?: string,
  table: CommentVisibilityColumns = CommentsTable,
) {
  const publicStatus = inArray(table.status, ["published", "deleted"]);
  return viewerId
    ? or(
        publicStatus,
        and(
          eq(table.userId, viewerId),
          inArray(table.status, ["pending", "verifying"]),
        ),
      )!
    : publicStatus;
}

export function isCommentVisibleToViewer(
  comment: { status: CommentStatus; userId: string | null },
  viewerId?: string,
) {
  return (
    comment.status === "published" ||
    comment.status === "deleted" ||
    (!!viewerId &&
      comment.userId === viewerId &&
      (comment.status === "pending" || comment.status === "verifying"))
  );
}

export function buildCommentWhereClause(options: {
  status?: CommentStatus | Array<CommentStatus>;
  postId?: number;
  momentId?: number;
  aboutArticleId?: number;
  userId?: string;
  viewerId?: string;
  rootId?: number | null;
  rootOnly?: boolean;
}) {
  const {
    status,
    postId,
    momentId,
    aboutArticleId,
    userId,
    viewerId,
    rootId,
    rootOnly,
  } = options;

  const whereClauses = [];

  if (postId) {
    whereClauses.push(eq(CommentsTable.postId, postId));
  }

  if (momentId) {
    whereClauses.push(eq(CommentsTable.momentId, momentId));
  }

  if (aboutArticleId) {
    whereClauses.push(eq(CommentsTable.aboutArticleId, aboutArticleId));
  }

  if (userId) {
    whereClauses.push(eq(CommentsTable.userId, userId));
  }

  if (rootOnly) {
    whereClauses.push(isNull(CommentsTable.rootId));
  } else if (rootId !== undefined) {
    if (rootId === null) {
      whereClauses.push(isNull(CommentsTable.rootId));
    } else {
      whereClauses.push(eq(CommentsTable.rootId, rootId));
    }
  }

  // logic:
  // 1. If viewerId is provided, we want (status: published) OR (userId: viewerId AND status: pending/verifying)
  // 2. If status is explicitly provided, we use that.

  if (viewerId && !status && !userId) {
    whereClauses.push(buildPublicCommentVisibility(viewerId));
  } else if (status) {
    if (Array.isArray(status)) {
      whereClauses.push(inArray(CommentsTable.status, status));
    } else {
      whereClauses.push(eq(CommentsTable.status, status));
    }
  }

  return whereClauses.length > 0 ? and(...whereClauses) : undefined;
}

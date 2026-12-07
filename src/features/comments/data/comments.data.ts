import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  like,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { alias } from "drizzle-orm/sqlite-core";
import {
  buildCommentWhereClause,
  buildPublicCommentVisibility,
} from "@/features/comments/data/helper";
import type { CommentStatus } from "@/lib/db/schema";
import {
  AboutArticleTable,
  CommentsTable,
  MomentsTable,
  PostsTable,
  user,
} from "@/lib/db/schema";

const DEFAULT_PAGE_SIZE = 20;
function safeLimit(value: number) {
  return Number.isFinite(value)
    ? Math.min(100, Math.max(1, Math.trunc(value)))
    : DEFAULT_PAGE_SIZE;
}
function safeOffset(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

export type CommentTarget =
  | { postId: number }
  | { momentId: number }
  | { aboutArticleId: number }
  | { postId: number; momentId?: undefined };

type CommentTargetColumns = {
  postId: AnySQLiteColumn;
  momentId: AnySQLiteColumn;
  aboutArticleId: AnySQLiteColumn;
};

function buildCommentTargetCondition(
  target: CommentTarget,
  table: CommentTargetColumns = CommentsTable,
) {
  return and(
    "postId" in target && target.postId != null
      ? eq(table.postId, target.postId)
      : isNull(table.postId),
    "momentId" in target && target.momentId != null
      ? eq(table.momentId, target.momentId)
      : isNull(table.momentId),
    "aboutArticleId" in target
      ? eq(table.aboutArticleId, target.aboutArticleId)
      : isNull(table.aboutArticleId),
  );
}

function buildPublicReplyCondition(
  db: DB,
  target: CommentTarget,
  rootId: number,
  options: { status?: CommentStatus | Array<CommentStatus>; viewerId?: string },
) {
  const rootComment = alias(CommentsTable, "visible_root_comment");
  return and(
    buildCommentWhereClause({ ...target, rootId, ...options }),
    buildCommentTargetCondition(target),
    buildPublicCommentVisibility(options.viewerId),
    // This is part of each data/count query, not an earlier existence read.
    exists(
      db
        .select({ id: rootComment.id })
        .from(rootComment)
        .where(
          and(
            eq(rootComment.id, rootId),
            isNull(rootComment.rootId),
            buildCommentTargetCondition(target, rootComment),
            buildPublicCommentVisibility(options.viewerId, rootComment),
          ),
        ),
    ),
  );
}

export async function insertComment(
  db: DB,
  data: typeof CommentsTable.$inferInsert,
) {
  const [comment] = await db.insert(CommentsTable).values(data).returning();
  return comment;
}

export async function findCommentById(db: DB, id: number) {
  return await db.query.CommentsTable.findFirst({
    where: eq(CommentsTable.id, id),
  });
}

export async function getRootCommentsByTarget(
  db: DB,
  target: CommentTarget,
  options: {
    offset?: number;
    limit?: number;
    status?: CommentStatus | Array<CommentStatus>;
    viewerId?: string;
  } = {},
) {
  const { offset = 0, limit = DEFAULT_PAGE_SIZE, status, viewerId } = options;

  const conditions = and(
    buildCommentWhereClause({ ...target, status, viewerId, rootOnly: true }),
    buildCommentTargetCondition(target),
    buildPublicCommentVisibility(viewerId),
  );

  const comments = await db
    .select({
      id: CommentsTable.id,
      content: CommentsTable.content,
      rootId: CommentsTable.rootId,
      replyToCommentId: CommentsTable.replyToCommentId,
      postId: CommentsTable.postId,
      momentId: CommentsTable.momentId,
      aboutArticleId: CommentsTable.aboutArticleId,
      userId: CommentsTable.userId,
      status: CommentsTable.status,
      aiReason: CommentsTable.aiReason,
      createdAt: CommentsTable.createdAt,
      updatedAt: CommentsTable.updatedAt,
      user: {
        id: user.id,
        name: user.name,
        image: user.image,
        role: user.role,
      },
    })
    .from(CommentsTable)
    .leftJoin(user, eq(CommentsTable.userId, user.id))
    .where(conditions)
    .orderBy(desc(CommentsTable.createdAt))
    .limit(safeLimit(limit))
    .offset(safeOffset(offset));

  return comments;
}

export async function getRootCommentsByTargetCount(
  db: DB,
  target: CommentTarget,
  options: {
    status?: CommentStatus | Array<CommentStatus>;
    viewerId?: string;
  } = {},
) {
  const { status, viewerId } = options;

  const conditions = and(
    buildCommentWhereClause({ ...target, status, viewerId, rootOnly: true }),
    buildCommentTargetCondition(target),
    buildPublicCommentVisibility(viewerId),
  );

  const result = await db
    .select({ count: count() })
    .from(CommentsTable)
    .where(conditions);

  return result[0].count;
}

export async function getReplyCountByRootId(
  db: DB,
  target: CommentTarget,
  rootId: number,
  options: {
    status?: CommentStatus | Array<CommentStatus>;
    viewerId?: string;
  } = {},
) {
  const { status, viewerId } = options;

  const conditions = buildPublicReplyCondition(db, target, rootId, {
    status,
    viewerId,
  });

  const result = await db
    .select({ count: count() })
    .from(CommentsTable)
    .where(conditions);

  return result[0].count;
}

export async function getRepliesByRootId(
  db: DB,
  target: CommentTarget,
  rootId: number,
  options: {
    offset?: number;
    limit?: number;
    status?: CommentStatus | Array<CommentStatus>;
    viewerId?: string;
  } = {},
) {
  const { offset = 0, limit = DEFAULT_PAGE_SIZE, status, viewerId } = options;

  const conditions = buildPublicReplyCondition(db, target, rootId, {
    status,
    viewerId,
  });

  const replyToComment = alias(CommentsTable, "public_reply_to_comment");
  const replyToUser = alias(user, "public_reply_to_user");
  const replies = await db
    .select({
      id: CommentsTable.id,
      content: CommentsTable.content,
      rootId: CommentsTable.rootId,
      replyToCommentId: CommentsTable.replyToCommentId,
      postId: CommentsTable.postId,
      momentId: CommentsTable.momentId,
      aboutArticleId: CommentsTable.aboutArticleId,
      userId: CommentsTable.userId,
      status: CommentsTable.status,
      aiReason: CommentsTable.aiReason,
      createdAt: CommentsTable.createdAt,
      updatedAt: CommentsTable.updatedAt,
      user: {
        id: user.id,
        name: user.name,
        image: user.image,
        role: user.role,
      },
      replyTo: {
        id: replyToUser.id,
        name: replyToUser.name,
      },
    })
    .from(CommentsTable)
    .leftJoin(user, eq(CommentsTable.userId, user.id))
    .leftJoin(
      replyToComment,
      and(
        eq(CommentsTable.replyToCommentId, replyToComment.id),
        or(
          and(eq(replyToComment.id, rootId), isNull(replyToComment.rootId)),
          eq(replyToComment.rootId, rootId),
        ),
        buildCommentTargetCondition(target, replyToComment),
        buildPublicCommentVisibility(viewerId, replyToComment),
        ne(replyToComment.status, "deleted"),
      ),
    )
    .leftJoin(replyToUser, eq(replyToComment.userId, replyToUser.id))
    .where(conditions)
    .orderBy(CommentsTable.createdAt)
    .limit(safeLimit(limit))
    .offset(safeOffset(offset));

  return replies;
}

export async function getRepliesByRootIdCount(
  db: DB,
  target: CommentTarget,
  rootId: number,
  options: {
    status?: CommentStatus | Array<CommentStatus>;
    viewerId?: string;
  } = {},
) {
  const { status, viewerId } = options;

  const conditions = buildPublicReplyCondition(db, target, rootId, {
    status,
    viewerId,
  });

  const result = await db
    .select({ count: count() })
    .from(CommentsTable)
    .where(conditions);

  return result[0].count;
}

export async function getCommentsByUserId(
  db: DB,
  userId: string,
  options: {
    offset?: number;
    limit?: number;
    status?: CommentStatus | Array<CommentStatus>;
  } = {},
) {
  const { offset = 0, limit = DEFAULT_PAGE_SIZE, status } = options;

  const conditions = buildCommentWhereClause({ userId, status });

  const comments = await db
    .select()
    .from(CommentsTable)
    .where(conditions)
    .orderBy(desc(CommentsTable.createdAt))
    .limit(safeLimit(limit))
    .offset(safeOffset(offset));

  return comments;
}

export async function getCommentsByPostIds(db: DB, postIds: number[]) {
  if (postIds.length === 0) return [];

  const comments = await db
    .select({
      id: CommentsTable.id,
      content: CommentsTable.content,
      rootId: CommentsTable.rootId,
      replyToCommentId: CommentsTable.replyToCommentId,
      status: CommentsTable.status,
      aiReason: CommentsTable.aiReason,
      postId: CommentsTable.postId,
      momentId: CommentsTable.momentId,
      userId: CommentsTable.userId,
      createdAt: CommentsTable.createdAt,
      updatedAt: CommentsTable.updatedAt,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    })
    .from(CommentsTable)
    .leftJoin(user, eq(CommentsTable.userId, user.id))
    .where(inArray(CommentsTable.postId, postIds))
    .orderBy(asc(CommentsTable.createdAt), asc(CommentsTable.id));

  return comments;
}

export async function getAllComments(
  db: DB,
  options: {
    offset?: number;
    limit?: number;
    status?: CommentStatus | Array<CommentStatus>;
    postId?: number;
    momentId?: number;
    aboutArticleId?: number;
    userId?: string;
    userName?: string;
    postAuthorId?: string;
  } = {},
) {
  const {
    offset = 0,
    limit = DEFAULT_PAGE_SIZE,
    status,
    postId,
    momentId,
    aboutArticleId,
    userId,
    userName,
    postAuthorId,
  } = options;

  const conditions = buildCommentWhereClause({
    status,
    postId,
    momentId,
    aboutArticleId,
    userId,
  });
  const finalConditions = and(
    conditions,
    userName ? like(user.name, `%${userName}%`) : undefined,
    postAuthorId !== undefined
      ? or(isNull(CommentsTable.postId), eq(PostsTable.authorId, postAuthorId))
      : undefined,
  );

  const parentComment = alias(CommentsTable, "parent_comment");
  const parentUser = alias(user, "parent_user");

  const comments = await db
    .select({
      id: CommentsTable.id,
      content: CommentsTable.content,
      rootId: CommentsTable.rootId,
      replyToCommentId: CommentsTable.replyToCommentId,
      postId: CommentsTable.postId,
      momentId: CommentsTable.momentId,
      aboutArticleId: CommentsTable.aboutArticleId,
      userId: CommentsTable.userId,
      status: CommentsTable.status,
      aiReason: CommentsTable.aiReason,
      createdAt: CommentsTable.createdAt,
      updatedAt: CommentsTable.updatedAt,
      user: {
        id: user.id,
        name: user.name,
        image: user.image,
        role: user.role,
      },
      post: {
        title: PostsTable.title,
        slug: PostsTable.slug,
      },
      moment: {
        id: MomentsTable.id,
      },
      about: {
        id: AboutArticleTable.id,
        title: AboutArticleTable.title,
      },
      replyToUser: {
        id: parentUser.id,
        name: parentUser.name,
      },
    })
    .from(CommentsTable)
    .leftJoin(user, eq(CommentsTable.userId, user.id))
    .leftJoin(PostsTable, eq(CommentsTable.postId, PostsTable.id))
    .leftJoin(MomentsTable, eq(CommentsTable.momentId, MomentsTable.id))
    .leftJoin(
      AboutArticleTable,
      eq(CommentsTable.aboutArticleId, AboutArticleTable.id),
    )
    .leftJoin(
      parentComment,
      eq(CommentsTable.replyToCommentId, parentComment.id),
    )
    .leftJoin(parentUser, eq(parentComment.userId, parentUser.id))
    .where(finalConditions)
    .orderBy(desc(CommentsTable.createdAt))
    .limit(safeLimit(limit))
    .offset(safeOffset(offset));

  return comments;
}

export async function getAllCommentsCount(
  db: DB,
  options: {
    status?: CommentStatus | Array<CommentStatus>;
    postId?: number;
    momentId?: number;
    aboutArticleId?: number;
    userId?: string;
    userName?: string;
    postAuthorId?: string;
  } = {},
) {
  const {
    status,
    postId,
    momentId,
    aboutArticleId,
    userId,
    userName,
    postAuthorId,
  } = options;

  const conditions = buildCommentWhereClause({
    status,
    postId,
    momentId,
    aboutArticleId,
    userId,
  });
  const finalConditions = and(
    conditions,
    userName ? like(user.name, `%${userName}%`) : undefined,
    postAuthorId !== undefined
      ? or(isNull(CommentsTable.postId), eq(PostsTable.authorId, postAuthorId))
      : undefined,
  );

  let query = db.select({ count: count() }).from(CommentsTable).$dynamic();

  if (userName) {
    query = query.leftJoin(user, eq(CommentsTable.userId, user.id));
  }
  if (postAuthorId !== undefined) {
    query = query.leftJoin(PostsTable, eq(CommentsTable.postId, PostsTable.id));
  }

  const result = await query.where(finalConditions);

  return result[0].count;
}

export async function updateComment(
  db: DB,
  id: number,
  data: Partial<Omit<typeof CommentsTable.$inferInsert, "id" | "createdAt">>,
  expectedStatus?: CommentStatus,
) {
  const [comment] = await db
    .update(CommentsTable)
    .set(data)
    .where(
      and(
        eq(CommentsTable.id, id),
        expectedStatus ? eq(CommentsTable.status, expectedStatus) : undefined,
      ),
    )
    .returning();
  return comment;
}

export async function deleteComment(db: DB, id: number) {
  await db.delete(CommentsTable).where(eq(CommentsTable.id, id));
}

export async function getUserCommentStats(db: DB, userId: string) {
  const [stats] = await db
    .select({
      totalComments: count(),
      rejectedComments: sql<number>`sum(case when ${CommentsTable.status} = 'deleted' then 1 else 0 end)`,
    })
    .from(CommentsTable)
    .where(eq(CommentsTable.userId, userId));

  const [userInfo] = await db
    .select({
      registeredAt: user.createdAt,
    })
    .from(user)
    .where(eq(user.id, userId));

  return {
    totalComments: stats.totalComments || 0,
    rejectedComments: Number(stats.rejectedComments) || 0,
    registeredAt: userInfo.registeredAt,
  };
}

export async function getCommentAuthorWithEmail(db: DB, commentId: number) {
  const result = await db
    .select({
      userId: CommentsTable.userId,
      userName: user.name,
      userEmail: user.email,
      userRole: user.role,
    })
    .from(CommentsTable)
    .leftJoin(user, eq(CommentsTable.userId, user.id))
    .where(eq(CommentsTable.id, commentId))
    .limit(1);

  if (
    result.length === 0 ||
    !result[0].userId ||
    !result[0].userName ||
    !result[0].userEmail
  ) {
    return null;
  }

  return {
    id: result[0].userId,
    name: result[0].userName,
    email: result[0].userEmail,
    role: result[0].userRole,
  };
}

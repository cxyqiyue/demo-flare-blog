import { and, eq, inArray, sql } from "drizzle-orm";
import {
  CategoriesTable,
  CommentsTable,
  MediaTable,
  PageViewsTable,
  PostCategoriesTable,
  PostsTable,
  PostTagsTable,
  PublicPostTagsTable,
  TagsTable,
  user,
} from "@/lib/db/schema";
import type { StartExportInput } from "../import-export.schema";
import type { NativeArchive } from "../native-archive.schema";

/** Export-only queries avoid leaking authentication columns and cap materialized rows. */
export async function readArchiveRows(db: DB, input: StartExportInput) {
  const ids = input.postIds?.length
    ? inArray(
        PostsTable.id,
        sql`(SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(input.postIds)}))`,
      )
    : undefined;
  const rows = await db
    .select({ post: PostsTable, authorEmail: user.email })
    .from(PostsTable)
    .leftJoin(user, eq(user.id, PostsTable.authorId))
    .where(
      and(ids, input.status ? eq(PostsTable.status, input.status) : undefined),
    )
    .limit(501);
  if (rows.length > 500)
    throw new Error("Archive Post budget exceeded; export in batches");
  const sourceIds = JSON.stringify(rows.map((row) => row.post.id));
  const selected = sql`(SELECT CAST(value AS INTEGER) FROM json_each(${sourceIds}))`;
  const comments = await db
    .select({ comment: CommentsTable, userEmail: user.email })
    .from(CommentsTable)
    .leftJoin(user, eq(user.id, CommentsTable.userId))
    .where(inArray(CommentsTable.postId, selected))
    .limit(10001);
  const pageViews = await db
    .select()
    .from(PageViewsTable)
    .where(inArray(PageViewsTable.postId, selected))
    .limit(50001);
  const tags = await db
    .select({ postId: PostTagsTable.postId, tag: TagsTable })
    .from(PostTagsTable)
    .innerJoin(TagsTable, eq(TagsTable.id, PostTagsTable.tagId))
    .where(inArray(PostTagsTable.postId, selected));
  const publicTags = await db
    .select()
    .from(PublicPostTagsTable)
    .where(inArray(PublicPostTagsTable.postId, selected));
  const assignments = await db
    .select()
    .from(PostCategoriesTable)
    .where(inArray(PostCategoriesTable.postId, selected));
  const categories = await db.select().from(CategoriesTable);
  const media = await db.select().from(MediaTable).limit(10001);
  if (
    comments.length > 10000 ||
    pageViews.length > 50000 ||
    media.length > 10000
  )
    throw new Error("Archive entity budget exceeded; export in batches");
  const byCategory = new Map(
    categories.map((category) => [
      category.id,
      { name: category.name, createdAt: category.createdAt.toISOString() },
    ]),
  );
  const archive: NativeArchive = {
    version: "2.0",
    origins: [],
    media: [],
    posts: rows.map(({ post, authorEmail }) => {
      const assignment = assignments.find((row) => row.postId === post.id);
      return {
        id: post.id,
        title: post.title,
        slug: post.slug,
        summary: post.summary,
        status: post.status,
        visibility: post.visibility,
        authorEmail,
        contentJson: post.contentJson,
        publicContentJson: post.publicContentJson,
        publicSnapshotJson: post.publicSnapshotJson,
        publicSlug: post.publicSlug,
        publicTags: post.publicSnapshotJson
          ? post.publicSnapshotJson.tags.map((tag) => ({
              name: tag.name,
              createdAt: new Date(tag.createdAt * 1000).toISOString(),
            }))
          : publicTags
              .filter((tag) => tag.postId === post.id)
              .map((tag) => ({
                name: tag.name,
                createdAt: tag.createdAt.toISOString(),
              })),
        publicContentRenderVersion: post.publicContentRenderVersion,
        passwordChannel: post.passwordChannel,
        passwordHint: post.passwordHint,
        readTimeInMinutes: post.readTimeInMinutes,
        publishedAt: post.publishedAt?.toISOString() ?? null,
        pinnedAt: post.pinnedAt?.toISOString() ?? null,
        createdAt: post.createdAt.toISOString(),
        updatedAt: post.updatedAt.toISOString(),
        tags: tags
          .filter((row) => row.postId === post.id)
          .map(({ tag }) => ({
            name: tag.name,
            createdAt: tag.createdAt.toISOString(),
          })),
        category: byCategory.get(assignment?.categoryId ?? -1) ?? null,
        publicCategory: post.publicSnapshotJson
          ? post.publicSnapshotJson.category
            ? {
                name: post.publicSnapshotJson.category.name,
                createdAt:
                  byCategory.get(post.publicSnapshotJson.category.id)
                    ?.createdAt ?? post.createdAt.toISOString(),
              }
            : null
          : (byCategory.get(assignment?.publicCategoryId ?? -1) ?? null),
      };
    }),
    comments: comments.map(({ comment, userEmail }) => ({
      id: comment.id,
      postId: comment.postId!,
      rootId: comment.rootId,
      replyToCommentId: comment.replyToCommentId,
      content: comment.content,
      status: comment.status,
      aiReason: comment.aiReason,
      userEmail,
      createdAt: comment.createdAt.toISOString(),
      updatedAt: comment.updatedAt.toISOString(),
    })),
    pageViews: pageViews.map((view) => ({
      postId: view.postId,
      visitorHash: view.visitorHash,
      createdAt: view.createdAt.toISOString(),
    })),
  };
  return { archive, media };
}

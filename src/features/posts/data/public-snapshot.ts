import { sql } from "drizzle-orm";
import { PostsTable, type PublicPostSnapshot } from "@/lib/db/schema/posts.table";

// CASE distinguishes an intentional published null from absent legacy metadata.
export const publicPostTitle = sql<string>`CASE WHEN ${PostsTable.publicSnapshotJson} IS NULL THEN ${PostsTable.title} ELSE json_extract(${PostsTable.publicSnapshotJson}, '$.title') END`;
export const publicPostSummary = sql<string | null>`CASE WHEN ${PostsTable.publicSnapshotJson} IS NULL THEN ${PostsTable.summary} ELSE json_extract(${PostsTable.publicSnapshotJson}, '$.summary') END`;
export const publicPostSlug = sql<string>`COALESCE(${PostsTable.publicSlug}, ${PostsTable.slug})`;
export const publicPostReadTime = sql<number>`CASE WHEN ${PostsTable.publicSnapshotJson} IS NULL THEN ${PostsTable.readTimeInMinutes} ELSE json_extract(${PostsTable.publicSnapshotJson}, '$.readTimeInMinutes') END`;
export const publicPostPublishedAt = sql`CASE WHEN ${PostsTable.publicSnapshotJson} IS NULL THEN ${PostsTable.publishedAt} ELSE json_extract(${PostsTable.publicSnapshotJson}, '$.publishedAt') END`.mapWith(PostsTable.publishedAt);
export const publicPostUpdatedAt = sql`CASE WHEN ${PostsTable.publicSnapshotJson} IS NULL THEN ${PostsTable.updatedAt} ELSE json_extract(${PostsTable.publicSnapshotJson}, '$.updatedAt') END`.mapWith(PostsTable.updatedAt);
export const publicPostCategoryId = sql<number | null>`json_extract(${PostsTable.publicSnapshotJson}, '$.category.id')`;
export const publicPostCategoryName = sql<string | null>`json_extract(${PostsTable.publicSnapshotJson}, '$.category.name')`;

export function projectPublicPost<T extends {
  title: string;
  slug: string;
  summary: string | null;
  readTimeInMinutes: number;
  publishedAt: Date | null;
  updatedAt: Date;
  publicSnapshotJson?: PublicPostSnapshot | null;
  publicSlug?: string | null;
}>(post: T) {
  const snapshot = post.publicSnapshotJson;
  if (!snapshot) return post;
  return {
    ...post,
    title: snapshot.title,
    summary: snapshot.summary,
    slug: post.publicSlug ?? snapshot.slug,
    readTimeInMinutes: snapshot.readTimeInMinutes,
    publishedAt: snapshot.publishedAt == null ? null : new Date(snapshot.publishedAt * 1000),
    updatedAt: new Date(snapshot.updatedAt * 1000),
    tags: snapshot.tags.map((tag) => ({ ...tag, createdAt: new Date(tag.createdAt * 1000) })),
    category: snapshot.category,
    categoryId: snapshot.category?.id ?? null,
  };
}

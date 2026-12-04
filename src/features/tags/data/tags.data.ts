import { and, asc, count, desc, eq, exists, gt, inArray, ne, sql } from "drizzle-orm";
import { buildPostWhereClause } from "@/features/posts/data/helper";
import { PostsTable, PostTagsTable, TagsTable } from "@/lib/db/schema";
import { PublicPostTagsTable } from "@/lib/db/schema/posts.table";
import { updatePost } from "@/features/posts/data/posts.data";
import { publicPostSlug } from "@/features/posts/data/public-snapshot";

/**
 * Get all tags, optionally sorted
 */
export async function getAllTags(
  db: DB,
  options: {
    sortBy?: "name" | "createdAt";
    sortDir?: "asc" | "desc";
  } = {},
) {
  const { sortBy = "name", sortDir = "asc" } = options;

  const orderFn = sortDir === "asc" ? asc : desc;
  const orderColumn =
    sortBy === "createdAt" ? TagsTable.createdAt : TagsTable.name;

  return await db.select().from(TagsTable).orderBy(orderFn(orderColumn));
}

/**
 * Get all tags with their post counts
 */
export async function getAllTagsWithCount(
  db: DB,
  options: {
    sortBy?: "name" | "createdAt" | "postCount";
    sortDir?: "asc" | "desc";
    publicOnly?: boolean;
  } = {},
) {
  const { sortBy = "name", sortDir = "asc", publicOnly = false } = options;
  if (publicOnly) {
    const orderFn = sortDir === "asc" ? asc : desc;
    return await db.select({ id: PublicPostTagsTable.tagId, name: PublicPostTagsTable.name, createdAt: PublicPostTagsTable.createdAt, postCount: count(PublicPostTagsTable.postId).as("postCount") })
      .from(PublicPostTagsTable).innerJoin(PostsTable, eq(PublicPostTagsTable.postId, PostsTable.id))
      .where(buildPostWhereClause({ publicOnly: true, allowedVisibilities: ["public"] }))
      .groupBy(PublicPostTagsTable.tagId, PublicPostTagsTable.name)
      .orderBy(orderFn(sortBy === "postCount" ? sql`postCount` : sortBy === "createdAt" ? PublicPostTagsTable.createdAt : PublicPostTagsTable.name));
  }

  const query = db
    .select({
      id: TagsTable.id,
      name: TagsTable.name,
      createdAt: TagsTable.createdAt,
      postCount: count(PostTagsTable.postId).as("postCount"),
    })
    .from(TagsTable)
    .leftJoin(PostTagsTable, eq(TagsTable.id, PostTagsTable.tagId))
    .groupBy(TagsTable.id)
    .$dynamic();

  if (publicOnly) {
    // Only count published & publicly-visible posts
    // (private/password posts 对前台不可对待，不应计入公开标签数)
    query
      .innerJoin(PostsTable, eq(PostTagsTable.postId, PostsTable.id))
      .where(
        buildPostWhereClause({
          publicOnly: true,
          allowedVisibilities: ["public"],
        }),
      )
      .having(gt(count(PostTagsTable.postId), 0));
  }

  const orderFn = sortDir === "asc" ? asc : desc;

  if (sortBy === "postCount") {
    query.orderBy(orderFn(sql`postCount`));
  } else if (sortBy === "createdAt") {
    query.orderBy(orderFn(TagsTable.createdAt));
  } else {
    query.orderBy(orderFn(TagsTable.name));
  }

  return await query;
}

/**
 * Find a tag by ID
 */
export async function findTagById(db: DB, id: number) {
  return await db.query.TagsTable.findFirst({
    where: eq(TagsTable.id, id),
  });
}

/**
 * Find a tag by name
 */
export async function findTagByName(db: DB, name: string) {
  return await db.query.TagsTable.findFirst({
    where: eq(TagsTable.name, name),
  });
}

/**
 * Insert a new tag
 */
export async function insertTag(db: DB, data: typeof TagsTable.$inferInsert) {
  const [tag] = await db.insert(TagsTable).values(data).returning();
  return tag;
}

/**
 * Update a tag
 */
export async function updateTag(
  db: DB,
  id: number,
  data: Partial<Omit<typeof TagsTable.$inferInsert, "id" | "createdAt">>,
) {
  const update = db.update(TagsTable).set(data).where(eq(TagsTable.id, id)).returning();
  const results = await db.batch([
    db.update(PostsTable).set({ saveToken: sql`lower(hex(randomblob(16)))`, updatedAt: sql`${PostsTable.updatedAt}` }).where(and(inArray(PostsTable.id, db.select({ id: PostTagsTable.postId }).from(PostTagsTable).where(eq(PostTagsTable.tagId, id))), exists(db.select({ id: TagsTable.id }).from(TagsTable).where(and(eq(TagsTable.id, id), data.name === undefined ? sql`0` : ne(TagsTable.name, data.name)))))),
    update,
  ]);
  return results[1][0];
}

/**
 * Delete a tag
 */
export async function deleteTag(db: DB, id: number) {
  await db.batch([
    db.update(PostsTable).set({ saveToken: sql`lower(hex(randomblob(16)))`, updatedAt: sql`${PostsTable.updatedAt}` }).where(inArray(PostsTable.id, db.select({ id: PostTagsTable.postId }).from(PostTagsTable).where(eq(PostTagsTable.tagId, id)))),
    db.delete(TagsTable).where(eq(TagsTable.id, id)),
  ]);
}

/**
 * Get tags for a specific post
 */
export async function getTagsByPostId(
  db: DB,
  postId: number,
  options: { authorId?: string } = {},
) {
  const results = await db
    .select({
      id: TagsTable.id,
      name: TagsTable.name,
      createdAt: TagsTable.createdAt,
    })
    .from(PostTagsTable)
    .innerJoin(TagsTable, eq(PostTagsTable.tagId, TagsTable.id))
    .innerJoin(PostsTable, eq(PostTagsTable.postId, PostsTable.id))
    .where(
      and(
        eq(PostTagsTable.postId, postId),
        options.authorId === undefined
          ? undefined
          : eq(PostsTable.authorId, options.authorId),
      ),
    )
    .orderBy(asc(TagsTable.name));

  return results;
}

/**
 * Set tags for a post (replace all existing tags).
 * Uses db.batch() to execute delete + insert in a single roundtrip.
 */
export async function setPostTags(
  db: DB,
  postId: number,
  tagIds: Array<number>,
) {
  const post = await db.query.PostsTable.findFirst({ where: eq(PostsTable.id, postId) });
  if (!post) return null;
  return updatePost(db, postId, {}, { authorId: post.authorId, generation: post.publicationGeneration, saveToken: post.saveToken }, { tagIds });
}

/**
 * Check if a tag name exists
 */
export async function nameExists(
  db: DB,
  name: string,
  options: { excludeId?: number } = {},
): Promise<boolean> {
  const { excludeId } = options;
  const conditions = [eq(TagsTable.name, name)];
  if (excludeId) {
    conditions.push(ne(TagsTable.id, excludeId));
  }
  const results = await db
    .select({ id: TagsTable.id })
    .from(TagsTable)
    .where(and(...conditions))
    .limit(1);
  return results.length > 0;
}

/**
 * Delete all tag associations for a post.
 */
export async function deletePostTagAssociations(db: DB, postId: number) {
  await db.delete(PostTagsTable).where(eq(PostTagsTable.postId, postId));
}

/**
 * Get published posts associated with a tag (for cache invalidation)
 */
export async function getPublishedPostsByTagId(db: DB, tagId: number) {
  const results = await db
    .select({
      id: PostsTable.id,
      slug: publicPostSlug,
    })
    .from(PublicPostTagsTable)
    .innerJoin(PostsTable, eq(PublicPostTagsTable.postId, PostsTable.id))
    .where(
      and(
        eq(PublicPostTagsTable.tagId, tagId),
        buildPostWhereClause({ publicOnly: true, excludeRestricted: false }),
      ),
    );

  return results;
}

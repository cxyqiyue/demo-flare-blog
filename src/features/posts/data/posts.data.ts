import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  like,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { buildMediaReferenceWrite } from "@/features/media/data/media-references.data";
import type { SortDirection, SortField } from "@/features/posts/data/helper";
import {
  buildPostOrderByClause,
  buildPostWhereClause,
} from "@/features/posts/data/helper";
import type { PostListItem } from "@/features/posts/schema/posts.schema";
import { firstPostImage } from "@/features/posts/utils/first-image";
import type { PostStatus, PostVisibility, Tag } from "@/lib/db/schema";
import {
  CategoriesTable,
  PostCategoriesTable,
  PostRevisionsTable,
  PostsTable,
  PostTagsTable,
  TagsTable,
} from "@/lib/db/schema";
import { user } from "@/lib/db/schema/auth.table";
import {
  type PublicPostSnapshot,
  PublicPostTagsTable,
} from "@/lib/db/schema/posts.table";
import {
  projectPublicPost,
  publicPostCategoryName,
  publicPostPublishedAt,
  publicPostReadTime,
  publicPostSlug,
  publicPostSummary,
  publicPostTitle,
  publicPostUpdatedAt,
} from "./public-snapshot";
import {
  buildRevisionInsert,
  type GuardedWriteOptions,
  postWriteTarget,
  prepareRevisionReferences,
  type RevisionWrite,
} from "./save-state";

const DEFAULT_PAGE_SIZE = 12;
const DEFAULT_SITEMAP_BATCH_SIZE = 500;

export type SitemapPostRow = {
  id: number;
  slug: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  publishedAt: Date | null;
};

export type AdjacentPostRow = {
  id: number;
  title: string;
  slug: string;
  publishedAt: Date | null;
};

export async function insertPost(db: DB, data: typeof PostsTable.$inferInsert) {
  const [post] = await db.insert(PostsTable).values(data).returning();
  return post;
}

export async function getPosts(
  db: DB,
  options: {
    offset?: number;
    limit?: number;
    status?: PostStatus;
    publicOnly?: boolean;
    search?: string;
    sortDir?: SortDirection;
    sortBy?: SortField;
    /** 仅返回指定作者创建的文章；未提供时不按作者过滤 */
    authorId?: string;
  } = {},
) {
  const {
    offset = 0,
    limit = DEFAULT_PAGE_SIZE,
    sortDir,
    sortBy,
    ...filters
  } = options;
  const whereClause = buildPostWhereClause(filters);
  const orderByClause = buildPostOrderByClause(
    sortDir,
    sortBy,
    !!filters.publicOnly,
  );
  const conditions = [];
  if (whereClause) {
    conditions.push(whereClause);
  }
  if (options.authorId) {
    conditions.push(eq(PostsTable.authorId, options.authorId));
  }

  const posts = await db
    .select(filters.publicOnly ? PUBLIC_POST_LIST_COLUMNS : POST_LIST_COLUMNS)
    .from(PostsTable)
    .leftJoin(user, eq(PostsTable.authorId, user.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .limit(Math.min(limit, 50))
    .offset(offset)
    .orderBy(orderByClause);
  const items = posts as Array<PostListItem>;
  if (filters.publicOnly) return await addPublicCoverImages(db, items);
  return items;
}

export async function getPostsCount(
  db: DB,
  options: {
    status?: PostStatus;
    publicOnly?: boolean;
    search?: string;
    /** 仅统计指定作者创建的文章；未提供时不按作者过滤 */
    authorId?: string;
  } = {},
) {
  const whereClause = buildPostWhereClause(options);
  const conditions = [];
  if (whereClause) {
    conditions.push(whereClause);
  }
  if (options.authorId) {
    conditions.push(eq(PostsTable.authorId, options.authorId));
  }
  const totalNumberofPosts = await db
    .select({ count: count() })
    .from(PostsTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined);
  return totalNumberofPosts[0].count;
}

/**
 * Get posts with cursor-based pagination
 * @param cursor - The id of the last item from previous page
 * @param limit - Number of items per page
 */
export async function getPostsCursor(
  db: DB,
  options: {
    cursor?: number;
    limit?: number;
    publicOnly?: boolean;
    tagName?: string;
    categoryName?: string;
    excludePinned?: boolean;
    /** 列表中允许的可见性；管理员传含 private 的集合，否则默认公开+密码 */
    allowedVisibilities?: Array<PostVisibility>;
    privateAuthorId?: string;
  } = {},
): Promise<{
  items: Array<PostListItem>;
  nextCursor: number | null;
}> {
  const {
    cursor,
    limit = DEFAULT_PAGE_SIZE,
    publicOnly,
    tagName,
    categoryName,
    excludePinned,
    allowedVisibilities,
    privateAuthorId,
  } = options;

  // Build base conditions from helper
  const baseConditions = buildPostWhereClause({
    publicOnly,
    allowedVisibilities,
    privateAuthorId,
  });

  // Add cursor condition if provided
  const conditions = [];
  if (baseConditions) {
    conditions.push(baseConditions);
  }

  if (cursor) {
    const reference = await db.query.PostsTable.findFirst({
      where: eq(PostsTable.id, cursor),
      columns: { publishedAt: true, id: true, publicSnapshotJson: true },
    });

    const referenceDate =
      reference?.publicSnapshotJson?.publishedAt == null
        ? reference?.publishedAt
        : new Date(reference.publicSnapshotJson.publishedAt * 1000);
    if (reference && referenceDate) {
      conditions.push(
        or(
          publicOnly
            ? lt(
                publicPostPublishedAt,
                Math.floor(referenceDate.getTime() / 1000),
              )
            : lt(PostsTable.publishedAt, referenceDate),
          and(
            publicOnly
              ? eq(
                  publicPostPublishedAt,
                  Math.floor(referenceDate.getTime() / 1000),
                )
              : eq(PostsTable.publishedAt, referenceDate),
            lt(PostsTable.id, reference.id),
          ),
        ),
      );
    } else if (reference) {
      // Fallback if somehow publishedAt is null (shouldn't happen for published posts)
      conditions.push(lt(PostsTable.id, cursor));
    }
  }

  if (tagName) {
    conditions.push(eq(PublicPostTagsTable.name, tagName));
  }

  if (categoryName) conditions.push(eq(publicPostCategoryName, categoryName));

  if (excludePinned) {
    conditions.push(sql`${PostsTable.pinnedAt} IS NULL`);
  }

  let query = db
    .select(publicOnly ? PUBLIC_POST_LIST_COLUMNS : POST_LIST_COLUMNS)
    .from(PostsTable)
    .leftJoin(user, eq(PostsTable.authorId, user.id))
    .$dynamic();

  if (tagName) {
    query = query.innerJoin(
      PublicPostTagsTable,
      eq(PostsTable.id, PublicPostTagsTable.postId),
    );
  }

  const itemsWithPotentialNext = await query
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(publicPostPublishedAt), desc(PostsTable.id))
    .limit(limit + 1);

  // Check if there's a next page
  const hasMore = itemsWithPotentialNext.length > limit;
  const listItems = itemsWithPotentialNext.slice(
    0,
    limit,
  ) as Array<PostListItem>;
  const items = listItems;

  // Fetch tags for all items
  if (items.length > 0) {
    const postIds = items.map((p) => p.id);
    const tagsResults = await db
      .select({
        postId: PublicPostTagsTable.postId,
        tag: {
          id: PublicPostTagsTable.tagId,
          name: PublicPostTagsTable.name,
          createdAt: PublicPostTagsTable.createdAt,
        },
      })
      .from(PublicPostTagsTable)
      .where(inArray(PublicPostTagsTable.postId, postIds));

    // Map tags back to items
    const tagsByPostId = new Map<number, Array<Tag>>();
    for (const result of tagsResults) {
      const existing = tagsByPostId.get(result.postId) ?? [];
      existing.push(result.tag);
      tagsByPostId.set(result.postId, existing);
    }

    items.forEach((item) => {
      item.tags = tagsByPostId.get(item.id) ?? [];
    });
  }

  const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;

  return {
    items: publicOnly ? await addPublicCoverImages(db, items) : items,
    nextCursor,
  };
}

export async function getPublishedPostsForSitemapBatch(
  db: DB,
  options: {
    cursor?: {
      publishedAt: Date;
      id: number;
    };
    limit?: number;
  } = {},
): Promise<Array<SitemapPostRow>> {
  const { cursor, limit = DEFAULT_SITEMAP_BATCH_SIZE } = options;

  return await db
    .select({
      id: PostsTable.id,
      slug: publicPostSlug,
      createdAt: PostsTable.createdAt,
      updatedAt: publicPostUpdatedAt,
      publishedAt: publicPostPublishedAt,
    })
    .from(PostsTable)
    .where(
      and(
        eq(PostsTable.status, "published"),
        eq(PostsTable.visibility, "public"),
        isNotNull(publicPostPublishedAt),
        sql`date(${publicPostPublishedAt}, 'unixepoch') <= date('now')`,
        cursor
          ? or(
              lt(
                publicPostPublishedAt,
                Math.floor(cursor.publishedAt.getTime() / 1000),
              ),
              and(
                eq(
                  publicPostPublishedAt,
                  Math.floor(cursor.publishedAt.getTime() / 1000),
                ),
                lt(PostsTable.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(publicPostPublishedAt), desc(PostsTable.id))
    .limit(limit);
}

export async function findPostById(db: DB, id: number) {
  const post = await db.query.PostsTable.findFirst({
    where: eq(PostsTable.id, id),
    with: {
      postTags: {
        with: {
          tag: true,
        },
      },
      author: true,
    },
  });

  if (!post) return null;

  // Flatten tags and author
  const tags = post.postTags.map((pt) => pt.tag);
  const { postTags, author, ...rest } = post;
  const assignment = await db
    .select({ categoryId: PostCategoriesTable.categoryId })
    .from(PostCategoriesTable)
    .where(eq(PostCategoriesTable.postId, id))
    .get();
  return {
    ...rest,
    author: author?.name ?? null,
    tags,
    categoryId: assignment?.categoryId ?? null,
  };
}

/** Frozen publication metadata with the current access/owner/generation fields. */
export async function findPublishedSnapshotById(db: DB, id: number) {
  const post = await findPostById(db, id);
  return post ? projectPublicPost(post) : null;
}

export async function findPostsByIds(db: DB, ids: Array<number>) {
  if (ids.length === 0) return [];

  return await db
    .select({
      id: PostsTable.id,
      title: PostsTable.title,
      slug: PostsTable.slug,
      status: PostsTable.status,
      publishedAt: PostsTable.publishedAt,
      authorId: PostsTable.authorId,
    })
    .from(PostsTable)
    .where(inArray(PostsTable.id, ids));
}

export async function findPostsBySlugs(db: DB, slugs: string[]) {
  if (slugs.length === 0) return [];

  const posts = await db.query.PostsTable.findMany({
    where: and(
      buildPostWhereClause({ publicOnly: true }),
      inArray(publicPostSlug, slugs),
    ),
    columns: {
      publicSnapshotJson: true,
      publicSlug: true,
      id: true,
      title: true,
      summary: true,
      readTimeInMinutes: true,
      slug: true,
      status: true,
      visibility: true,
      passwordChannel: true,
      passwordHint: true,
      publishedAt: true,
      pinnedAt: true,
      skillId: true,
      authorId: true,
      createdAt: true,
      updatedAt: true,
      publicContentRenderVersion: true,
    },
    with: {
      postTags: {
        with: { tag: true },
      },
      author: true,
    },
  });

  return posts.map((p) => {
    const { author, ...rest } = p;
    return {
      ...projectPublicPost(rest),
      author: author?.name ?? null,
      tags:
        p.publicSnapshotJson?.tags.map((tag) => ({
          ...tag,
          createdAt: new Date(tag.createdAt * 1000),
        })) ?? p.postTags.map((pt) => pt.tag),
    };
  });
}

export async function findPostBySlug(
  db: DB,
  slug: string,
  options: { publicOnly?: boolean; excludeRestricted?: boolean } = {},
) {
  const { publicOnly = false, excludeRestricted = true } = options;

  const whereClause = buildPostWhereClause({
    publicOnly,
    excludeRestricted,
  });
  const post = await db.query.PostsTable.findFirst({
    where: and(
      publicOnly ? eq(publicPostSlug, slug) : eq(PostsTable.slug, slug),
      whereClause,
    ),
    with: {
      postTags: {
        with: {
          tag: true,
        },
      },
      author: true,
    },
  });

  if (!post) return null;

  // Flatten tags and author
  const tags = post.postTags.map((pt) => pt.tag);
  const { postTags, author, ...rest } = post;
  const category = await db
    .select({ id: CategoriesTable.id, name: CategoriesTable.name })
    .from(PostCategoriesTable)
    .innerJoin(
      CategoriesTable,
      eq(CategoriesTable.id, PostCategoriesTable.publicCategoryId),
    )
    .where(eq(PostCategoriesTable.postId, post.id))
    .get();
  return {
    ...(publicOnly ? projectPublicPost(rest) : rest),
    author: author?.name ?? null,
    tags:
      publicOnly && post.publicSnapshotJson
        ? post.publicSnapshotJson.tags.map((tag) => ({
            ...tag,
            createdAt: new Date(tag.createdAt * 1000),
          }))
        : tags,
    category:
      publicOnly && post.publicSnapshotJson
        ? post.publicSnapshotJson.category
        : (category ?? null),
  };
}

/**
 * 轻量门禁预检：只取鉴权所需 + 壳渲染所需字段（不取 contentJson，
 * 避免公开详情热路径多拉正文大字段）。仅命中已发布的文章。
 */
export async function findPostGateBySlug(db: DB, slug: string) {
  const whereClause = buildPostWhereClause({
    publicOnly: true,
    excludeRestricted: false,
  });
  const post = await db.query.PostsTable.findFirst({
    where: and(eq(publicPostSlug, slug), whereClause),
    columns: {
      publicSnapshotJson: true,
      publicSlug: true,
      id: true,
      slug: true,
      status: true,
      visibility: true,
      passwordHash: true,
      passwordChannel: true,
      passwordHint: true,
      title: true,
      summary: true,
      readTimeInMinutes: true,
      publishedAt: true,
      pinnedAt: true,
      createdAt: true,
      updatedAt: true,
      skillId: true,
      authorId: true,
      publicContentRenderVersion: true,
      publicationGeneration: true,
    },
    with: {
      author: { columns: { name: true } },
    },
  });
  if (!post) return null;
  const { author, ...rest } = post;
  return { ...projectPublicPost(rest), author: author?.name ?? null };
}

/** Minimal, current published Post gate for related-resource authorization. */
export async function findPostGateById(db: DB, id: number) {
  return (
    (await db.query.PostsTable.findFirst({
      where: and(
        eq(PostsTable.id, id),
        buildPostWhereClause({ publicOnly: true, excludeRestricted: false }),
      ),
      columns: {
        id: true,
        authorId: true,
        visibility: true,
        passwordHash: true,
      },
    })) ?? null
  );
}

type StoredPost = NonNullable<Awaited<ReturnType<typeof findPostById>>>;
type PostChanges = Partial<
  Omit<typeof PostsTable.$inferInsert, "id" | "createdAt">
>;
type PostRelations = {
  categoryId?: number | null;
  tagIds?: Array<number>;
  tagNames?: string[];
};

/** Prepare every side write before the final compare-and-swap. D1 batch is atomic. */
async function preparePostWrite(
  db: DB,
  current: StoredPost,
  data: PostChanges,
  expected: { authorId: string | null; generation: number; saveToken?: string },
  relations: PostRelations,
  options: GuardedWriteOptions,
  nextToken: string = crypto.randomUUID(),
) {
  const id = current.id;
  const state = {
    ...expected,
    saveToken: expected.saveToken ?? current.saveToken,
  };
  const publishing =
    options.publish ||
    (data.status === "published" && current.status !== "published");
  const editorialChange =
    !!publishing ||
    relations.categoryId !== undefined ||
    relations.tagIds !== undefined ||
    relations.tagNames !== undefined ||
    Object.entries(data).some(
      ([key, value]) =>
        value !== undefined &&
        !["pinnedAt", "updatedAt", "publicContentRenderVersion"].includes(key),
    );
  const tagIds =
    relations.tagIds === undefined ? undefined : [...new Set(relations.tagIds)];
  const tags =
    tagIds === undefined
      ? current.tags
      : tagIds.length
        ? await db.select().from(TagsTable).where(inArray(TagsTable.id, tagIds))
        : [];
  const effective = {
    ...current,
    ...data,
    tags,
    categoryId:
      relations.categoryId === undefined
        ? current.categoryId
        : relations.categoryId,
    updatedAt:
      data.updatedAt instanceof Date
        ? data.updatedAt
        : editorialChange
          ? new Date()
          : current.updatedAt,
  } as StoredPost;
  const snapshot =
    publishing && effective.status === "published"
      ? await buildPublicSnapshot(db, effective)
      : current.publicSnapshotJson;
  const taxonomyGuards: SQL[] = [];
  if (tagIds?.length)
    taxonomyGuards.push(
      sql`(SELECT count(*) FROM tags WHERE id IN (SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(tagIds)}))) = ${tagIds.length}`,
    );
  if (relations.categoryId != null)
    taxonomyGuards.push(
      exists(
        db
          .select({ id: CategoriesTable.id })
          .from(CategoriesTable)
          .where(eq(CategoriesTable.id, relations.categoryId)),
      ),
    );
  if (publishing && snapshot) {
    for (const tag of snapshot.tags)
      taxonomyGuards.push(
        exists(
          db
            .select({ id: TagsTable.id })
            .from(TagsTable)
            .where(and(eq(TagsTable.id, tag.id), eq(TagsTable.name, tag.name))),
        ),
      );
    if (snapshot.category)
      taxonomyGuards.push(
        exists(
          db
            .select({ id: CategoriesTable.id })
            .from(CategoriesTable)
            .where(
              and(
                eq(CategoriesTable.id, snapshot.category.id),
                eq(CategoriesTable.name, snapshot.category.name),
              ),
            ),
        ),
      );
  }
  const baseTarget = postWriteTarget(id, state, [
    ...(options.guards ?? []),
    ...taxonomyGuards,
  ]);
  const documents = [
    effective.contentJson,
    publishing ? effective.contentJson : current.publicContentJson,
    snapshot,
    effective.title,
    effective.summary,
  ];
  const media = await buildMediaReferenceWrite(db, {
    sourceType: "post",
    sourceId: String(id),
    documents,
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(baseTarget),
    ),
    ownOrigins: options.ownOrigins,
  });
  const revisionMedia = options.revision
    ? await prepareRevisionReferences(
        db,
        options.revision,
        baseTarget,
        options.ownOrigins,
      )
    : null;
  const guards = [
    ...taxonomyGuards,
    ...media.guards,
    ...(revisionMedia?.guards ?? []),
  ];
  const target = postWriteTarget(id, state, [
    ...(options.guards ?? []),
    ...guards,
  ]);
  const checkedMedia = await buildMediaReferenceWrite(db, {
    sourceType: "post",
    sourceId: String(id),
    documents,
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(target),
    ),
    ownOrigins: options.ownOrigins,
  });
  const checkedRevision = options.revision
    ? await prepareRevisionReferences(
        db,
        options.revision,
        target,
        options.ownOrigins,
      )
    : null;
  const matches = exists(
    db.select({ id: PostsTable.id }).from(PostsTable).where(target),
  );
  const queries: BatchItem<"sqlite">[] = [
    ...(options.before ?? []),
    ...(checkedRevision?.statements ?? []),
  ];
  if (options.revision)
    queries.push(buildRevisionInsert(db, options.revision, target));
  if (relations.categoryId !== undefined) {
    queries.push(
      db
        .insert(PostCategoriesTable)
        .select(
          db
            .select({
              postId: sql<number>`${id}`.as("post_id"),
              categoryId: sql<number | null>`${relations.categoryId}`.as(
                "category_id",
              ),
              publicCategoryId: sql<number | null>`NULL`.as(
                "public_category_id",
              ),
            })
            .from(PostsTable)
            .where(target),
        )
        .onConflictDoUpdate({
          target: PostCategoriesTable.postId,
          set: { categoryId: relations.categoryId },
        }),
    );
  }
  if (tagIds !== undefined) {
    queries.push(
      db
        .delete(PostTagsTable)
        .where(and(eq(PostTagsTable.postId, id), matches)),
    );
    if (tagIds.length)
      queries.push(
        db
          .insert(PostTagsTable)
          .select(
            sql`SELECT ${id}, CAST(value AS INTEGER) FROM json_each(${JSON.stringify(tagIds)}) WHERE ${matches}`,
          ),
      );
  }
  if (relations.tagNames !== undefined) {
    const names = [
      ...new Set(relations.tagNames.map((name) => name.trim()).filter(Boolean)),
    ];
    // Name creation and replacement share the same source/media/CAS guard.
    if (names.length)
      queries.push(
        db
          .insert(TagsTable)
          .select(
            sql`SELECT NULL, value, unixepoch() FROM json_each(${JSON.stringify(names)}) WHERE ${matches}`,
          )
          .onConflictDoNothing(),
      );
    queries.push(
      db
        .delete(PostTagsTable)
        .where(and(eq(PostTagsTable.postId, id), matches)),
    );
    if (names.length)
      queries.push(
        db.insert(PostTagsTable).select(
          db
            .select({
              postId: sql<number>`${id}`.as("post_id"),
              tagId: TagsTable.id,
            })
            .from(TagsTable)
            .where(and(inArray(TagsTable.name, names), matches)),
        ),
      );
  }
  if (publishing && snapshot) {
    queries.push(
      db
        .update(PostCategoriesTable)
        .set({ publicCategoryId: snapshot.category?.id ?? null })
        .where(and(eq(PostCategoriesTable.postId, id), matches)),
    );
    queries.push(
      db
        .delete(PublicPostTagsTable)
        .where(and(eq(PublicPostTagsTable.postId, id), matches)),
    );
    if (snapshot.tags.length)
      queries.push(
        db
          .insert(PublicPostTagsTable)
          .select(
            sql`SELECT ${id}, CAST(json_extract(value, '$.id') AS INTEGER), json_extract(value, '$.name'), CAST(json_extract(value, '$.createdAt') AS INTEGER) FROM json_each(${JSON.stringify(snapshot.tags)}) WHERE ${matches}`,
          ),
      );
  }
  if (options.revision?.reason === "auto")
    queries.push(
      db.delete(PostRevisionsTable).where(
        and(
          eq(PostRevisionsTable.postId, id),
          eq(PostRevisionsTable.reason, "auto"),
          matches,
          inArray(
            PostRevisionsTable.id,
            db
              .select({ id: PostRevisionsTable.id })
              .from(PostRevisionsTable)
              .where(
                and(
                  eq(PostRevisionsTable.postId, id),
                  eq(PostRevisionsTable.reason, "auto"),
                ),
              )
              .orderBy(
                desc(PostRevisionsTable.createdAt),
                desc(PostRevisionsTable.id),
              )
              .limit(100000)
              .offset(30),
          ),
        ),
      ),
    );
  const saveToken = editorialChange ? nextToken : current.saveToken;
  queries.push(...checkedMedia.statements);
  queries.push(
    db
      .update(PostsTable)
      .set({
        ...data,
        saveToken,
        updatedAt:
          data.updatedAt ?? (editorialChange ? new Date() : current.updatedAt),
        ...(publishing ||
        (data.status !== undefined && data.status !== current.status)
          ? {
              publicationGeneration: sql`${PostsTable.publicationGeneration} + 1`,
            }
          : {}),
        ...(publishing && snapshot
          ? {
              publicSnapshotJson: snapshot,
              publicSlug: snapshot.slug,
              publicContentJson: effective.contentJson,
              publicContentRenderVersion: null,
              publishedAt: new Date(snapshot.publishedAt! * 1000),
            }
          : {}),
      })
      .where(target)
      .returning(),
  );
  return { queries, guards, saveToken };
}

export async function updatePost(
  db: DB,
  id: number,
  data: PostChanges,
  expected?: {
    authorId: string | null;
    generation: number;
    saveToken?: string;
  },
  relations: PostRelations = {},
  options: GuardedWriteOptions = {},
) {
  const current = await findPostById(db, id);
  if (!current) return null;
  const prepared = await preparePostWrite(
    db,
    current,
    data,
    expected ?? {
      authorId: current.authorId,
      generation: current.publicationGeneration,
      saveToken: current.saveToken,
    },
    relations,
    options,
  );
  const results = await db.batch(
    prepared.queries as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
  );
  return (results.at(-1) as (typeof PostsTable.$inferSelect)[]).length
    ? await findPostById(db, id)
    : null;
}

export async function buildPublicSnapshot(
  db: DB,
  post: StoredPost,
): Promise<PublicPostSnapshot> {
  const category =
    post.categoryId == null
      ? null
      : await db
          .select({ id: CategoriesTable.id, name: CategoriesTable.name })
          .from(CategoriesTable)
          .where(eq(CategoriesTable.id, post.categoryId))
          .get();
  return {
    version: 1,
    title: post.title,
    summary: post.summary,
    slug: post.slug,
    readTimeInMinutes: post.readTimeInMinutes,
    publishedAt: Math.floor((post.publishedAt ?? new Date()).getTime() / 1000),
    updatedAt: Math.floor(post.updatedAt.getTime() / 1000),
    contentJson: post.contentJson,
    category: category ?? null,
    tags: post.tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      createdAt: Math.floor(tag.createdAt.getTime() / 1000),
    })),
    provenance: { metadata: "publication", body: "publication" },
  };
}

/** Explicit publish also republishes a saved draft of an already-live post. */
export async function beginPublication(
  db: DB,
  post: StoredPost,
  options: GuardedWriteOptions = {},
) {
  const prepared = await preparePostWrite(
    db,
    post,
    { updatedAt: post.updatedAt },
    {
      authorId: post.authorId,
      generation: post.publicationGeneration,
      saveToken: post.saveToken,
    },
    {},
    { ...options, publish: post.status === "published" },
  );
  // Unpublishing still invalidates work created under the previous generation.
  if (post.status !== "published") {
    prepared.queries[prepared.queries.length - 1] = db
      .update(PostsTable)
      .set({
        saveToken: crypto.randomUUID(),
        publicationGeneration: sql`${PostsTable.publicationGeneration} + 1`,
        updatedAt: sql`${PostsTable.updatedAt}`,
      })
      .where(
        postWriteTarget(
          post.id,
          {
            authorId: post.authorId,
            generation: post.publicationGeneration,
            saveToken: post.saveToken,
          },
          [...(options.guards ?? []), ...prepared.guards],
        ),
      )
      .returning();
  }
  const results = await db.batch(
    prepared.queries as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
  );
  return (results.at(-1) as (typeof PostsTable.$inferSelect)[])[0] ?? null;
}

/** Derived public writes retain the editorial CAS and validate all media in the same batch. */
async function writePublicProjection(
  db: DB,
  current: StoredPost,
  data: PostChanges,
  guards: SQL[],
  ownOrigins?: readonly string[],
) {
  const state = {
    authorId: current.authorId,
    generation: current.publicationGeneration,
    saveToken: current.saveToken,
  };
  // Derived writes keep the editor token, so compare the complete source snapshot too.
  guards = [
    ...guards,
    sql`${PostsTable.publicSnapshotJson} IS ${current.publicSnapshotJson == null ? null : JSON.stringify(current.publicSnapshotJson)}`,
  ];
  const base = postWriteTarget(current.id, state, guards);
  const documents = [
    data.contentJson === undefined ? current.contentJson : data.contentJson,
    data.publicContentJson === undefined
      ? current.publicContentJson
      : data.publicContentJson,
    data.publicSnapshotJson === undefined
      ? current.publicSnapshotJson
      : data.publicSnapshotJson,
    data.title === undefined ? current.title : data.title,
    data.summary === undefined ? current.summary : data.summary,
  ];
  const media = await buildMediaReferenceWrite(db, {
    sourceType: "post",
    sourceId: String(current.id),
    documents,
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(base),
    ),
    ownOrigins,
  });
  const target = postWriteTarget(current.id, state, [
    ...guards,
    ...media.guards,
  ]);
  const checked = await buildMediaReferenceWrite(db, {
    sourceType: "post",
    sourceId: String(current.id),
    documents,
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(target),
    ),
    ownOrigins,
  });
  const result = await db.batch([
    ...checked.statements,
    db
      .update(PostsTable)
      .set({ ...data, updatedAt: current.updatedAt })
      .where(target)
      .returning({ id: PostsTable.id }),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return (result.at(-1) as { id: number }[]).length
    ? findPostById(db, current.id)
    : null;
}

/** AI completion must not overwrite a later edit, manual summary, or publish. */
export async function updatePublicationSummary(
  db: DB,
  id: number,
  generation: number,
  previousSummary: string | null,
  summary: string,
  sourceContent: typeof PostsTable.$inferInsert.contentJson,
  options: { ownOrigins?: readonly string[] } = {},
) {
  const current = await findPostById(db, id);
  if (!current?.publicSnapshotJson) return null;
  const source = sourceContent == null ? null : JSON.stringify(sourceContent);
  const changes: PostChanges = {
    publicSnapshotJson: { ...current.publicSnapshotJson, summary },
  };
  return writePublicProjection(
    db,
    current,
    changes,
    [
      eq(PostsTable.status, "published"),
      eq(PostsTable.publicationGeneration, generation),
      sql`${publicPostSummary} IS ${previousSummary}`,
      sql`${PostsTable.publicContentJson} IS ${source}`,
    ],
    options.ownOrigins,
  );
}

/**
 * Batch-update the status of multiple posts.
 * - `publishedAt` is kept unchanged for already-published posts; posts without
 *   one get a single shared timestamp so their relative order is preserved.
 * - `updatedAt` is explicitly kept unchanged so admin list ordering (default
 *   sort: updatedAt DESC) is not disturbed by a batch operation.
 */
export async function batchUpdatePostsStatus(
  db: DB,
  ids: Array<number>,
  status: PostStatus,
  authorId?: string,
  options: {
    expectedPosts?: StoredPost[];
    revisions?: RevisionWrite[];
    ownOrigins?: readonly string[];
  } = {},
) {
  const loaded =
    options.expectedPosts ??
    (
      await Promise.all([...new Set(ids)].map((id) => findPostById(db, id)))
    ).filter((post): post is StoredPost => !!post);
  const posts = loaded.filter(
    (post) =>
      ids.includes(post.id) &&
      post.status !== status &&
      (authorId === undefined || post.authorId === authorId),
  );
  if (!posts.length) return [];
  const now = new Date();
  const plans = await Promise.all(
    posts.map((post) =>
      preparePostWrite(
        db,
        post,
        {
          status,
          publishedAt:
            status === "published"
              ? (post.publishedAt ?? now)
              : post.publishedAt,
          updatedAt: post.updatedAt,
        },
        {
          authorId: post.authorId,
          generation: post.publicationGeneration,
          saveToken: post.saveToken,
        },
        {},
        {
          revision: options.revisions?.find(
            (revision) => revision.postId === post.id,
          ),
          ownOrigins: options.ownOrigins,
        },
      ),
    ),
  );
  const allGuards = plans.flatMap((plan) => plan.guards);
  const queries: BatchItem<"sqlite">[] = [];
  const updateIndices: number[] = [];
  for (const [index, post] of posts.entries()) {
    // Earlier groups have committed their new token inside this same batch.
    // Requiring that token makes a failed first guard suppress every later group.
    const expectedStates = posts.map((candidate, i) => ({
      id: candidate.id,
      authorId: candidate.authorId,
      generation: candidate.publicationGeneration + (i < index ? 1 : 0),
      saveToken: i < index ? plans[i].saveToken : candidate.saveToken,
    }));
    const states = [
      sql`NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify(expectedStates)}) expected WHERE NOT EXISTS (SELECT 1 FROM posts actual WHERE actual.id = json_extract(expected.value, '$.id') AND actual.author_id IS json_extract(expected.value, '$.authorId') AND actual.publication_generation = json_extract(expected.value, '$.generation') AND actual.save_token = json_extract(expected.value, '$.saveToken')))`,
    ];
    const plan = await preparePostWrite(
      db,
      post,
      {
        status,
        publishedAt:
          status === "published" ? (post.publishedAt ?? now) : post.publishedAt,
        updatedAt: post.updatedAt,
      },
      {
        authorId: post.authorId,
        generation: post.publicationGeneration,
        saveToken: post.saveToken,
      },
      {},
      {
        guards: [...states, ...allGuards],
        revision: options.revisions?.find(
          (revision) => revision.postId === post.id,
        ),
        ownOrigins: options.ownOrigins,
      },
      plans[index].saveToken,
    );
    queries.push(...plan.queries);
    updateIndices.push(queries.length - 1);
  }
  const results = await db.batch(
    queries as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
  );
  return updateIndices.flatMap(
    (index) => results[index] as (typeof PostsTable.$inferSelect)[],
  );
}

export async function touchPostUpdatedAt(db: DB, id: number) {
  await db
    .update(PostsTable)
    .set({
      updatedAt: new Date(),
    })
    .where(eq(PostsTable.id, id));
}

export async function updatePublicContentSnapshot(
  db: DB,
  id: number,
  publicContentJson: typeof PostsTable.$inferInsert.publicContentJson,
  renderVersion?: string,
  expected?: {
    generation: number;
    ownOrigins?: readonly string[];
    sourceContent?: typeof PostsTable.$inferInsert.publicContentJson;
  },
) {
  const current = await findPostById(db, id);
  if (!current) return null;
  const guards = expected
    ? [
        eq(PostsTable.publicationGeneration, expected.generation),
        eq(PostsTable.status, "published"),
        ...(expected.sourceContent !== undefined
          ? [
              sql`${PostsTable.publicContentJson} IS ${expected.sourceContent === null ? null : JSON.stringify(expected.sourceContent)}`,
            ]
          : []),
      ]
    : [];
  return writePublicProjection(
    db,
    current,
    {
      publicContentJson,
      publicSnapshotJson: current.publicSnapshotJson
        ? {
            ...current.publicSnapshotJson,
            contentJson: publicContentJson ?? null,
          }
        : null,
      ...(renderVersion !== undefined
        ? { publicContentRenderVersion: renderVersion }
        : {}),
    },
    guards,
    expected?.ownOrigins,
  );
}

export async function deletePost(
  db: DB,
  id: number,
  expected?: {
    authorId: string | null;
    generation: number;
    saveToken?: string;
  },
) {
  const [deleted] = await db
    .delete(PostsTable)
    .where(
      and(
        eq(PostsTable.id, id),
        expected?.saveToken
          ? eq(PostsTable.saveToken, expected.saveToken)
          : undefined,
        expected
          ? sql`${PostsTable.authorId} IS ${expected.authorId}`
          : undefined,
        expected
          ? eq(PostsTable.publicationGeneration, expected.generation)
          : undefined,
      ),
    )
    .returning({ id: PostsTable.id });
  return deleted !== undefined;
}

/**
 * Check if a slug exists in the database
 * @param slug - The slug to check
 * @param excludeId - Optional post ID to exclude (for editing existing posts)
 */
export async function slugExists(
  db: DB,
  slug: string,
  options: { excludeId?: number } = {},
): Promise<boolean> {
  const { excludeId } = options;
  const conditions = [
    or(eq(PostsTable.slug, slug), eq(PostsTable.publicSlug, slug)),
  ];
  if (excludeId) {
    conditions.push(ne(PostsTable.id, excludeId));
  }
  const results = await db
    .select({ id: PostsTable.id })
    .from(PostsTable)
    .where(and(...conditions))
    .limit(1);
  return results.length > 0;
}

/**
 * 找出所有长得像 "baseSlug-%" 的 Slug
 */
export async function findSimilarSlugs(
  db: DB,
  baseSlug: string,
  options: { excludeId?: number } = {},
) {
  const conditions = [
    or(
      like(PostsTable.slug, `${baseSlug}-%`),
      like(PostsTable.publicSlug, `${baseSlug}-%`),
    )!,
  ];

  // 如果是编辑文章，要排除掉自己，防止把自己算作冲突
  if (options.excludeId) {
    conditions.push(ne(PostsTable.id, options.excludeId));
  }

  const results = await db
    .select({ slug: PostsTable.slug, publicSlug: PostsTable.publicSlug })
    .from(PostsTable)
    .where(and(...conditions));

  return [
    ...new Set(
      results.flatMap((row) =>
        [row.slug, row.publicSlug].filter(
          (slug): slug is string => !!slug && slug.startsWith(`${baseSlug}-`),
        ),
      ),
    ),
  ];
}

export async function getRelatedPostIds(
  db: DB,
  slug: string,
  options: { limit?: number } = {},
) {
  const { limit = 3 } = options;

  // 1. Get current post ID and its tags
  const currentPost = await db.query.PostsTable.findFirst({
    where: eq(publicPostSlug, slug),
    with: {
      postTags: true,
    },
    columns: { id: true, publicSnapshotJson: true },
  });

  if (!currentPost) {
    return [];
  }

  const tagIds =
    currentPost.publicSnapshotJson?.tags.map((tag) => tag.id) ??
    currentPost.postTags.map((pt) => pt.tagId);

  // 2. Find posts that share at least one tag
  // Return only IDs, ordered by match count
  const matchingPosts = await db
    .select({
      id: PostsTable.id,
      matchCount: sql<number>`count(${PublicPostTagsTable.tagId})`.as(
        "match_count",
      ),
    })
    .from(PostsTable)
    .innerJoin(
      PublicPostTagsTable,
      eq(PostsTable.id, PublicPostTagsTable.postId),
    )
    .where(
      and(
        ne(PostsTable.id, currentPost.id),
        buildPostWhereClause({ publicOnly: true }),
        inArray(PublicPostTagsTable.tagId, tagIds),
      ),
    )
    .groupBy(PostsTable.id)
    .orderBy(desc(sql`match_count`), desc(publicPostPublishedAt))
    .limit(limit);

  return matchingPosts.map((p) => p.id);
}

export async function getPublicPostsByIds(db: DB, ids: Array<number>) {
  if (ids.length === 0) return [];

  const whereClause = buildPostWhereClause({ publicOnly: true });

  const posts = await db
    .select({
      id: PostsTable.id,
      title: publicPostTitle,
      summary: publicPostSummary,
      readTimeInMinutes: publicPostReadTime,
      slug: publicPostSlug,
      status: PostsTable.status,
      visibility: PostsTable.visibility,
      passwordChannel: PostsTable.passwordChannel,
      passwordHint: PostsTable.passwordHint,
      publishedAt: publicPostPublishedAt,
      pinnedAt: PostsTable.pinnedAt,
      skillId: PostsTable.skillId,
      authorId: PostsTable.authorId,
      author: user.name,
      createdAt: PostsTable.createdAt,
      updatedAt: publicPostUpdatedAt,
      publicContentRenderVersion: PostsTable.publicContentRenderVersion,
      publicationGeneration: PostsTable.publicationGeneration,
    })
    .from(PostsTable)
    .leftJoin(user, eq(PostsTable.authorId, user.id))
    .where(and(inArray(PostsTable.id, ids), whereClause));

  return posts;
}

const POST_LIST_COLUMNS = {
  saveToken: PostsTable.saveToken,
  id: PostsTable.id,
  title: PostsTable.title,
  summary: PostsTable.summary,
  readTimeInMinutes: PostsTable.readTimeInMinutes,
  slug: PostsTable.slug,
  status: PostsTable.status,
  visibility: PostsTable.visibility,
  passwordChannel: PostsTable.passwordChannel,
  passwordHint: PostsTable.passwordHint,
  publishedAt: PostsTable.publishedAt,
  pinnedAt: PostsTable.pinnedAt,
  skillId: PostsTable.skillId,
  authorId: PostsTable.authorId,
  author: user.name,
  createdAt: PostsTable.createdAt,
  updatedAt: PostsTable.updatedAt,
  publicContentRenderVersion: PostsTable.publicContentRenderVersion,
  publicationGeneration: PostsTable.publicationGeneration,
} as const;

const { saveToken: _saveToken, ...PUBLIC_BASE_COLUMNS } = POST_LIST_COLUMNS;
const PUBLIC_POST_LIST_COLUMNS = {
  ...PUBLIC_BASE_COLUMNS,
  title: publicPostTitle,
  summary: publicPostSummary,
  slug: publicPostSlug,
  readTimeInMinutes: publicPostReadTime,
  publishedAt: publicPostPublishedAt,
  updatedAt: publicPostUpdatedAt,
};

async function addPublicCoverImages(
  db: DB,
  posts: Array<PostListItem>,
): Promise<Array<PostListItem>> {
  const ids = posts
    .filter(
      (post) => post.status === "published" && post.visibility === "public",
    )
    .map((post) => post.id);
  if (ids.length === 0)
    return posts.map((post) => ({ ...post, coverImage: null }));

  const rows = await db
    .select({
      id: PostsTable.id,
      content: PostsTable.publicContentJson,
    })
    .from(PostsTable)
    .where(
      and(
        inArray(PostsTable.id, ids),
        eq(PostsTable.status, "published"),
        eq(PostsTable.visibility, "public"),
      ),
    );
  const covers = new Map(
    rows.map(({ id, content }) => [id, firstPostImage(content)]),
  );
  return posts.map((post) => ({
    ...post,
    coverImage: covers.get(post.id) ?? null,
  }));
}

/**
 * Offset-based pagination for public posts (home page).
 * Pinned posts are shown once at the very top of the first page and are
 * excluded from the regular timestamp-ordered list, so they never occupy a
 * slot and push later posts down. Pagination only applies to regular posts.
 */
export async function getPublicPostsPage(
  db: DB,
  options: {
    offset?: number;
    limit?: number;
    /** 列表中允许的可见性；管理员传含 private 的集合，否则默认公开+密码 */
    allowedVisibilities?: Array<PostVisibility>;
    privateAuthorId?: string;
    paginatePinned?: boolean;
  } = {},
): Promise<{
  items: Array<PostListItem>;
  total: number;
  pageItemCount: number;
}> {
  const offset = options.offset ?? 0;
  const limit = Math.min(options.limit ?? 10, 50);

  const publicWhereClause = buildPostWhereClause({
    publicOnly: true,
    allowedVisibilities: options.allowedVisibilities,
    privateAuthorId: options.privateAuthorId,
  });
  const pageWhereClause = options.paginatePinned
    ? publicWhereClause
    : and(publicWhereClause, sql`${PostsTable.pinnedAt} IS NULL`);

  const [pagePosts, totalRows] = await Promise.all([
    db
      .select(PUBLIC_POST_LIST_COLUMNS)
      .from(PostsTable)
      .leftJoin(user, eq(PostsTable.authorId, user.id))
      .where(pageWhereClause)
      .orderBy(
        desc(PostsTable.pinnedAt),
        desc(publicPostPublishedAt),
        desc(PostsTable.id),
      )
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(PostsTable).where(pageWhereClause),
  ]);

  const total = totalRows[0]?.count ?? 0;

  let items = [] as Array<PostListItem>;

  // Pinned posts are prepended to the first page only; they are excluded from
  // the regular list above so they don't occupy a timestamp slot.
  if (!options.paginatePinned && offset === 0) {
    const pinnedPosts = await db
      .select(PUBLIC_POST_LIST_COLUMNS)
      .from(PostsTable)
      .leftJoin(user, eq(PostsTable.authorId, user.id))
      .where(and(publicWhereClause, isNotNull(PostsTable.pinnedAt)))
      .orderBy(desc(PostsTable.pinnedAt));
    items.push(...pinnedPosts);
  }

  items.push(...pagePosts);

  if (items.length > 0) {
    const postIds = items.map((p) => p.id);
    const tagsResults = await db
      .select({
        postId: PublicPostTagsTable.postId,
        tag: {
          id: PublicPostTagsTable.tagId,
          name: PublicPostTagsTable.name,
          createdAt: PublicPostTagsTable.createdAt,
        },
      })
      .from(PublicPostTagsTable)
      .where(inArray(PublicPostTagsTable.postId, postIds));

    const tagsByPostId = new Map<number, Array<Tag>>();
    for (const result of tagsResults) {
      const existing = tagsByPostId.get(result.postId) ?? [];
      existing.push(result.tag);
      tagsByPostId.set(result.postId, existing);
    }

    items.forEach((item) => {
      item.tags = tagsByPostId.get(item.id) ?? [];
    });
  }

  items = await addPublicCoverImages(db, items);
  return { items, total, pageItemCount: pagePosts.length };
}

/**
 * Find the immediately previous and next published posts relative to a post,
 * ordered by (publishedAt DESC, id DESC) which matches public list ordering.
 */
export async function findAdjacentPosts(
  db: DB,
  slug: string,
): Promise<{
  previous: AdjacentPostRow | null;
  next: AdjacentPostRow | null;
}> {
  const current = await db.query.PostsTable.findFirst({
    where: eq(publicPostSlug, slug),
    columns: { id: true, publishedAt: true, publicSnapshotJson: true },
  });

  if (!current?.publishedAt) {
    return { previous: null, next: null };
  }

  const currentPublishedAt =
    current.publicSnapshotJson?.publishedAt ??
    Math.floor(current.publishedAt.getTime() / 1000);
  const currentId = current.id;
  const baseConditions = buildPostWhereClause({ publicOnly: true });

  const adjacentQuery = (pinnedDir: "prev" | "next") => {
    const bounds =
      pinnedDir === "prev"
        ? or(
            lt(publicPostPublishedAt, currentPublishedAt),
            and(
              eq(publicPostPublishedAt, currentPublishedAt),
              lt(PostsTable.id, currentId),
            ),
          )
        : or(
            gt(publicPostPublishedAt, currentPublishedAt),
            and(
              eq(publicPostPublishedAt, currentPublishedAt),
              gt(PostsTable.id, currentId),
            ),
          );

    const order =
      pinnedDir === "prev"
        ? [desc(publicPostPublishedAt), desc(PostsTable.id)]
        : [asc(publicPostPublishedAt), asc(PostsTable.id)];

    return db
      .select({
        id: PostsTable.id,
        title: publicPostTitle,
        slug: publicPostSlug,
        publishedAt: publicPostPublishedAt,
      })
      .from(PostsTable)
      .where(and(baseConditions, bounds))
      .orderBy(...order)
      .limit(1);
  };

  const [previous, next] = await Promise.all([
    adjacentQuery("prev").then((rows) => rows[0] ?? null),
    adjacentQuery("next").then((rows) => rows[0] ?? null),
  ]);

  // Exclude the current post itself from either side (safety for same-id edge case)
  const isCurrent = (row: AdjacentPostRow | null) =>
    row !== null && row.id === current.id;

  return {
    previous: isCurrent(previous) ? null : previous,
    next: isCurrent(next) ? null : next,
  };
}

/**
 * Fetch full post data (including tags and content) for export or other detailed use cases.
 * Uses Drizzle relational queries for efficiency.
 */
export async function findFullPosts(
  db: DB,
  options: {
    ids?: Array<number>;
    status?: PostStatus;
  } = {},
) {
  const { ids, status } = options;
  const conditions = [];

  if (ids && ids.length > 0) {
    conditions.push(inArray(PostsTable.id, ids));
  }
  if (status) {
    conditions.push(eq(PostsTable.status, status));
  }

  const results = await db.query.PostsTable.findMany({
    where: conditions.length > 0 ? and(...conditions) : undefined,
    with: {
      postTags: {
        with: {
          tag: true,
        },
      },
      author: true,
    },
    orderBy: [desc(PostsTable.createdAt)],
  });

  return results.map((post) => {
    const { postTags, author, ...rest } = post;
    return {
      ...rest,
      author: author?.name ?? null,
      tags: postTags.map((pt) => pt.tag),
    };
  });
}

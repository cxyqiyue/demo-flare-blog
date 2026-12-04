import * as CacheService from "@/features/cache/cache.service";
import { mediaOwnOrigins } from "@/features/media/service/post-media-access.service";
import * as PostRepo from "@/features/posts/data/posts.data";
import { enqueuePostAutoSnapshot } from "@/features/posts/services/post-auto-snapshot.service";
import { prepareAutoRevision } from "@/features/posts/services/post-revisions.service";
import * as TagRepo from "@/features/tags/data/tags.data";
import type {
  CreateTagInput,
  DeleteTagInput,
  GetTagsByPostIdInput,
  GetTagsInput,
  SetPostTagsInput,
  Tag,
  TagWithCount,
  UpdateTagInput,
} from "@/features/tags/tags.schema";
import { isSuperAdmin } from "@/lib/auth/access";
import { err, ok } from "@/lib/errors";
import { purgeCDNCache } from "@/lib/invalidate";

/**
 * Get all tags (cached)
 */
export async function getTags(
  context: DbContext,
  data: GetTagsInput = {},
): Promise<Array<Tag | TagWithCount>> {
  const {
    sortBy = "name",
    sortDir = "asc",
    withCount = false,
    publicOnly = false,
  } = data;

  if (withCount) {
    return await TagRepo.getAllTagsWithCount(context.db, {
      sortBy,
      sortDir,
      publicOnly,
    });
  }
  return await TagRepo.getAllTags(context.db, {
    sortBy: sortBy === "postCount" ? "name" : sortBy,
    sortDir,
  });
}

/**
 * Get public tags list (edge-cached, invalidated by tags:list generation bump)
 * This ensures public site only shows "published" tag associations.
 */
export async function getPublicTags(
  context: DbContext & {
    executionCtx: ExecutionContext;
  },
) {
  // A fresh visibility/date gate is required even if cache invalidation fails.
  return await TagRepo.getAllTagsWithCount(context.db, {
    publicOnly: true,
    sortBy: "postCount",
    sortDir: "desc",
  });
}

/**
 * Get all tags with counts
 */
export async function getTagsWithCount(
  context: DbContext,
  data: GetTagsInput = {},
) {
  // We don't cache this for now as it's for admin management
  return await TagRepo.getAllTagsWithCount(context.db, data);
}

/**
 * Get tags for a specific post
 */
export async function getTagsByPostId(
  context: DbContext & { session: Session },
  data: GetTagsByPostIdInput,
) {
  const post = await context.db.query.PostsTable.findFirst({
    where: (posts, { eq }) => eq(posts.id, data.postId),
    columns: { authorId: true },
  });
  if (
    !post ||
    (!isSuperAdmin(context.session.user, context.env) &&
      post.authorId !== context.session.user.id)
  )
    return [];
  // Recheck ownership in the association query as well: a transfer between
  // the authorization read and this statement must not reveal private tags.
  return await TagRepo.getTagsByPostId(context.db, data.postId, {
    authorId: isSuperAdmin(context.session.user, context.env)
      ? undefined
      : context.session.user.id,
  });
}

// ============ Admin Service Methods ============

/**
 * Create a new tag
 */

/**
 * Helper to invalidate caches related to tags and their associated posts.
 *
 * 采用保守策略：
 * 1. 无论如何都轮换 tags:list generation（标签变动必然影响标签云）
 * 2. 如果有受影响的文章，轮换文章缓存 generation 并清理对应 CDN 缓存
 * 3. 如果没有受影响的文章（可能是 DB/缓存不同步），bump 所有版本号
 */
async function invalidateTagRelatedCache(
  context: DbContext,
  affectedPosts: Array<{ id: number; slug: string }>,
) {
  // 1. 无论如何都轮换标签云 generation
  await CacheService.bumpVersion(context, "tags:list");

  if (affectedPosts.length > 0) {
    // 2. 轮换文章缓存 generation 并清理受影响文章的 CDN 缓存
    const cdnUrls = ["/", "/posts"];
    for (const post of affectedPosts) {
      cdnUrls.push(`/post/${encodeURIComponent(post.slug)}`);
    }

    await Promise.all([
      CacheService.bumpVersion(context, "posts:list"),
      CacheService.bumpVersion(context, "posts:detail"),
      purgeCDNCache(context.env, { urls: cdnUrls }),
    ]);
  } else {
    // 3. 保守策略：可能是 DB/缓存不同步，bump 所有版本号
    await Promise.all([
      CacheService.bumpVersion(context, "posts:detail"),
      CacheService.bumpVersion(context, "posts:list"),
      purgeCDNCache(context.env, { urls: ["/", "/posts"] }),
    ]);
  }
}

export const createTag = async (context: DbContext, data: CreateTagInput) => {
  const exists = await TagRepo.nameExists(context.db, data.name);
  if (exists) {
    return err({ reason: "TAG_NAME_ALREADY_EXISTS" });
  }

  const tag = await TagRepo.insertTag(context.db, {
    name: data.name,
  });

  return ok(tag);
};

/**
 * Update a tag
 */
export async function updateTag(
  context: DbContext & { executionCtx: ExecutionContext },
  data: UpdateTagInput,
) {
  const existingTag = await TagRepo.findTagById(context.db, data.id);
  if (!existingTag) {
    return err({ reason: "TAG_NOT_FOUND" });
  }

  if (data.data.name && data.data.name !== existingTag.name) {
    const exists = await TagRepo.nameExists(context.db, data.data.name, {
      excludeId: data.id,
    });
    if (exists) {
      return err({ reason: "TAG_NAME_ALREADY_EXISTS" });
    }
  }

  const affectedPosts = await TagRepo.getPublishedPostsByTagId(
    context.db,
    data.id,
  );

  const tag = await TagRepo.updateTag(context.db, data.id, data.data);

  context.executionCtx.waitUntil(
    invalidateTagRelatedCache(context, affectedPosts),
  );

  return ok(tag);
}

/**
 * Delete a tag
 */
export async function deleteTag(
  context: DbContext & { executionCtx: ExecutionContext },
  data: DeleteTagInput,
) {
  const tag = await TagRepo.findTagById(context.db, data.id);
  if (!tag) {
    return err({ reason: "TAG_NOT_FOUND" });
  }

  // Fetch published posts associated with this tag BEFORE deleting
  const affectedPosts = await TagRepo.getPublishedPostsByTagId(
    context.db,
    data.id,
  );

  await TagRepo.deleteTag(context.db, data.id);

  context.executionCtx.waitUntil(
    invalidateTagRelatedCache(context, affectedPosts),
  );

  return ok({ success: true });
}

/**
 * Set tags for a post (edit only, no cache invalidation)
 *
 * 编辑页面改标签只影响 DB，不触发 KV 变化。
 * KV 只在"发布"时刷新。
 */
type TagWriteContext = DbContext & {
  session?: Session | null;
  principal?: unknown;
};
async function savePostTags(
  context: TagWriteContext,
  data: { postId: number; saveToken?: string },
  relations: { tagIds?: number[]; tagNames?: string[] },
) {
  const post = await PostRepo.findPostById(context.db, data.postId);
  if (!post) return err({ reason: "POST_NOT_FOUND" });
  if (
    (context.principal && !context.session) ||
    (context.session && !isSuperAdmin(context.session.user, context.env))
  )
    return err({ reason: "PERMISSION_DENIED" });
  if (data.saveToken !== undefined && data.saveToken !== post.saveToken)
    return err({ reason: "POST_SAVE_CONFLICT" });
  const revision = await prepareAutoRevision(context.db, post);
  const saved = await PostRepo.updatePost(
    context.db,
    post.id,
    {},
    {
      authorId: post.authorId,
      generation: post.publicationGeneration,
      saveToken: data.saveToken ?? post.saveToken,
    },
    relations,
    { revision, ownOrigins: mediaOwnOrigins(context.env) },
  );
  if (!saved) return err({ reason: "POST_SAVE_CONFLICT" });
  await enqueuePostAutoSnapshot(context, { postId: post.id, source: "tags" });
  return ok({ postId: post.id, saveToken: saved.saveToken, tags: saved.tags });
}
export async function setPostTags(
  context: TagWriteContext,
  data: SetPostTagsInput,
) {
  return savePostTags(context, data, { tagIds: data.tagIds });
}
export async function setPostTagsByNames(
  context: TagWriteContext,
  data: { postId: number; saveToken?: string; tagNames: string[] },
) {
  return savePostTags(context, data, { tagNames: data.tagNames });
}

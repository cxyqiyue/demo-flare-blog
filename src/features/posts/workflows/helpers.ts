import * as CacheService from "@/features/cache/cache.service";
import * as PostRepo from "@/features/posts/data/posts.data";
import * as SearchService from "@/features/search/service/search.service";
import { getDb } from "@/lib/db";
import { purgePostCDNCache } from "@/lib/invalidate";

export async function fetchPost(env: Env, postId: number) {
  return await PostRepo.findPublishedSnapshotById(getDb(env), postId);
}

export function isCurrentPublication(
  post: { status: string; publicationGeneration: number } | null,
  generation: number | undefined,
  isPublished = true,
): boolean {
  // Legacy events have no durable generation. They cannot safely mutate a
  // publication created since deployment; generation-zero rows remain usable.
  return (
    !!post &&
    post.status === (isPublished ? "published" : "draft") &&
    post.publicationGeneration === (generation ?? 0)
  );
}

/** Rotate public generations only after their backing public state commits. */
export async function invalidatePostCaches(
  env: Env,
  slug: string,
  options?: { skipVersionBump?: boolean },
) {
  const tasks: Array<Promise<unknown>> = [purgePostCDNCache(env, slug)];
  if (!options?.skipVersionBump)
    tasks.push(
      CacheService.bumpVersion({ env }, "posts:list"),
      CacheService.bumpVersion({ env }, "posts:detail"),
      CacheService.bumpVersion({ env }, "tags:list"),
    );
  await Promise.all(tasks);
}

export async function upsertPostSearchIndex(
  env: Env,
  post: {
    id: number;
    slug: string;
    visibility: string;
    title: string;
    summary: string | null;
    publicContentJson?: Parameters<
      typeof SearchService.upsert
    >[1]["contentJson"];
    contentJson?: Parameters<typeof SearchService.upsert>[1]["contentJson"];
    tags: Array<{ name: string }>;
    publicationGeneration?: number;
  },
) {
  if (post.visibility !== "public")
    return await SearchService.deleteIndex(
      { env },
      { id: post.id },
      { generation: post.publicationGeneration },
    );
  return await SearchService.upsert(
    { env },
    {
      id: post.id,
      slug: post.slug,
      title: post.title,
      summary: post.summary,
      contentJson: post.publicContentJson ?? null,
      tags: post.tags.map((t) => t.name),
    },
    { generation: post.publicationGeneration },
  );
}

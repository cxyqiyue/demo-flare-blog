import { getByID, insert, search as oramaSearch, remove } from "@orama/orama";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  projectPublicPost,
  publicPostPublishedAt,
  publicPostSlug,
  publicPostSummary,
  publicPostTitle,
} from "@/features/posts/data/public-snapshot";
import { convertToPlainText } from "@/features/posts/utils/content";
import { createMyDb } from "@/features/search/model/schema";
import {
  getOramaDb,
  getOramaMeta,
  isOramaIndexCurrent,
  markOramaIndexRebuilt,
  persistOramaDb,
  persistOramaDbDeferred,
} from "@/features/search/model/store";
import {
  CONTENT_SLICE,
  SNIPPET_SLICE,
} from "@/features/search/search.constants";
import type {
  DeleteSearchDocInput,
  SearchQueryInput,
  UpsertSearchDocInput,
} from "@/features/search/search.schema";
import {
  buildSnippet,
  getMatchedTerms,
} from "@/features/search/utils/search.utils";
import { PostsTable } from "@/lib/db/schema";

const rebuildingIndexes = new WeakMap<
  Env,
  Promise<Awaited<ReturnType<typeof buildPublicIndex>>>
>();

async function rebuildPublicIndex(context: DbContext) {
  const pending = rebuildingIndexes.get(context.env);
  if (pending) return pending;
  const rebuilding = buildPublicIndex(context).finally(() => {
    rebuildingIndexes.delete(context.env);
  });
  rebuildingIndexes.set(context.env, rebuilding);
  return rebuilding;
}

export async function search(context: DbContext, data: SearchQueryInput) {
  const stored = await getOramaDb(context.env);
  // A per-document upsert must never bless an old whole-index payload.
  const db = isOramaIndexCurrent(stored)
    ? stored
    : (await rebuildPublicIndex(context)).searchDb;
  const result = await oramaSearch(db, {
    term: data.q,
    limit: Math.min(data.limit, 25),
  });

  // The index is an eventually consistent read model, never an access authority.
  // Recheck D1 on every request before exposing indexed text, including old hits
  // left behind by a visibility change or a delayed/failed index update.
  const postIds = result.hits
    .map((hit) => Number(hit.document.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  if (postIds.length === 0) return [];

  const publicPosts = await context.db
    .select({
      id: PostsTable.id,
      generation: PostsTable.publicationGeneration,
      contentJson: PostsTable.publicContentJson,
      publicSnapshotJson: PostsTable.publicSnapshotJson,
      title: publicPostTitle,
      summary: publicPostSummary,
      slug: publicPostSlug,
    })
    .from(PostsTable)
    .where(
      and(
        inArray(PostsTable.id, postIds),
        eq(PostsTable.status, "published"),
        eq(PostsTable.visibility, "public"),
        sql`date(${publicPostPublishedAt}, 'unixepoch') <= date('now')`,
      ),
    );
  const publicPostRows = new Map(
    publicPosts.map((post) => [String(post.id), post]),
  );

  return result.hits
    .filter((hit) => {
      const row = publicPostRows.get(hit.document.id);
      // Pre-generation indexes may have been built from editable draft text.
      // They must be rebuilt from public snapshots before any hit is trusted.
      if (!row || row.generation !== hit.document.generation) return false;
      // Even a same-generation delayed upsert may carry draft taxonomy. Hiding
      // tags in the response would not undo Orama's already-computed membership.
      const publicTags =
        row.publicSnapshotJson?.tags.map((tag) => tag.name) ?? [];
      const indexedTags = hit.document.tags ?? [];
      return (
        indexedTags.length === publicTags.length &&
        publicTags.every((tag) => indexedTags.includes(tag))
      );
    })
    .map((hit) => {
      const row = publicPostRows.get(hit.document.id)!;
      const document = {
        ...hit.document,
        title: row.title,
        summary: row.summary ?? "",
        slug: row.slug,
        content: convertToPlainText(row.contentJson),
        tags: row.publicSnapshotJson?.tags.map((tag) => tag.name) ?? [],
      };
      const { score } = hit;
      const titleHighlight = buildSnippet({
        text: document.title,
        terms: getMatchedTerms(hit, "title"),
        fallbackTerm: data.q,
      });
      const summaryHighlight = buildSnippet({
        text: document.summary,
        terms: getMatchedTerms(hit, "summary"),
        fallbackTerm: data.q,
      });
      const contentHighlight = buildSnippet({
        text: document.content,
        terms: getMatchedTerms(hit, "content"),
        fallbackTerm: data.q,
      });

      return {
        post: {
          id: document.id,
          slug: document.slug,
          title: document.title,
          summary: document.summary,
          tags: document.tags,
        },
        score,
        matches: {
          title: titleHighlight,
          summary: summaryHighlight,
          contentSnippet: contentHighlight,
        },
      };
    });
}

export async function upsert(
  context: { env: Env },
  data: UpsertSearchDocInput,
  options?: { immediate?: boolean; generation?: number },
) {
  const db = await getOramaDb(context.env);

  const indexed = getByID(db, data.id.toString());
  if (
    options?.generation !== undefined &&
    indexed &&
    (indexed.generation ?? 0) > options.generation
  )
    return { id: data.id };
  if (indexed) await remove(db, data.id.toString());

  const plain = convertToPlainText(data.contentJson ?? null);
  const content =
    plain.length > CONTENT_SLICE ? plain.slice(0, CONTENT_SLICE) : plain;
  const summary =
    data.summary && data.summary.trim().length > 0
      ? data.summary
      : content.slice(0, SNIPPET_SLICE);

  await insert(db, {
    id: data.id.toString(),
    generation: options?.generation ?? 0,
    slug: data.slug,
    title: data.title,
    summary,
    content,
    tags: data.tags ?? [],
  });

  if (options?.immediate) {
    await persistOramaDb(context.env, db);
    return { id: data.id };
  }

  // 延迟持久化：Workflow 中的多次 upsert/delete 会合并为一次 KV 写入。
  // 返回 flushPromise 供调方通过 waitUntil 保持 Worker 存活。
  const flushPromise = persistOramaDbDeferred(context.env, db);
  return { id: data.id, flushPromise };
}

export async function deleteIndex(
  context: { env: Env },
  data: DeleteSearchDocInput,
  options?: { immediate?: boolean; generation?: number },
) {
  const db = await getOramaDb(context.env);
  const indexed = getByID(db, data.id.toString());
  if (
    options?.generation !== undefined &&
    indexed &&
    (indexed.generation ?? 0) > options.generation
  )
    return { id: data.id };
  if (indexed) await remove(db, data.id.toString());

  if (options?.immediate) {
    await persistOramaDb(context.env, db);
    return { id: data.id };
  }

  const flushPromise = persistOramaDbDeferred(context.env, db);
  return { id: data.id, flushPromise };
}

async function buildPublicIndex(context: DbContext) {
  const { env, db } = context;
  const start = Date.now();
  console.log("[search] Start backfilling index...");

  const searchDb = await createMyDb();

  const posts = await db.query.PostsTable.findMany({
    where: and(
      eq(PostsTable.status, "published"),
      eq(PostsTable.visibility, "public"),
      sql`date(${publicPostPublishedAt}, 'unixepoch') <= date('now')`,
    ),
  });

  for (const rawPost of posts) {
    const post = projectPublicPost(rawPost);
    if (!post.title || !post.slug) continue;
    const plain = convertToPlainText(post.publicContentJson);
    const content =
      plain.length > CONTENT_SLICE ? plain.slice(0, CONTENT_SLICE) : plain;
    const summary =
      post.summary && post.summary.trim().length > 0
        ? post.summary
        : content.slice(0, SNIPPET_SLICE);

    const tags = post.publicSnapshotJson?.tags.map((tag) => tag.name) ?? [];

    await insert(searchDb, {
      id: post.id.toString(),
      generation: post.publicationGeneration,
      title: post.title,
      slug: post.slug,
      tags,
      summary,
      content,
    });
  }

  markOramaIndexRebuilt(searchDb);
  await persistOramaDb(env, searchDb);

  const duration = Date.now() - start;
  console.log(`[search] Indexed ${posts.length} posts in ${duration}ms`);

  return { searchDb, indexed: posts.length, duration };
}

export async function rebuildIndex(context: DbContext) {
  const { indexed, duration } = await rebuildPublicIndex(context);
  return { indexed, duration };
}

export async function getIndexVersion(context: DbContext) {
  return await getOramaMeta(context.env);
}

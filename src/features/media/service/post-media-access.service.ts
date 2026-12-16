import { and, asc, eq, gt, inArray, type SQL } from "drizzle-orm";
import { isPrivateTaskStorageKey } from "@/features/import-export/private-storage";
import { getLinkedMediaKeys } from "@/features/posts/data/post-media.data";
import {
  canReadPost,
  createViewerAccess,
  UNAUTHENTICATED_VIEWER,
  type ViewerAccess,
} from "@/features/posts/services/post-access.service";
import { isPublishDateDue } from "@/features/posts/utils/date";
import { MediaTable, type Post, PostsTable } from "@/lib/db/schema";
import {
  collectManagedMediaReferences,
  contentReferencesMedia,
  type ManagedMediaReference,
  type MediaIdentity,
  mediaIdentityKey,
  normalizeMediaIdentity,
  rewriteManagedMediaUrls,
} from "../utils/post-media-access";

export { rewriteManagedMediaUrls } from "../utils/post-media-access";

export type MediaAccessPost = Pick<
  Post,
  | "id"
  | "authorId"
  | "visibility"
  | "passwordHash"
  | "status"
  | "publishedAt"
  | "contentJson"
  | "publicContentJson"
>;

export type MediaAccessContext = DbContext & {
  viewer?: ViewerAccess;
  session?: { user: { id: string; email: string; role?: string | null } };
};

export function mediaOwnOrigins(
  env: Env,
  extra: readonly string[] = [],
): string[] {
  const extendedEnv = env as Env & { CDN_DOMAIN?: string };
  return [
    extendedEnv.DOMAIN,
    extendedEnv.CDN_DOMAIN,
    extendedEnv.BETTER_AUTH_URL,
    ...extra,
  ].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}

export function mediaViewer(context: MediaAccessContext): ViewerAccess {
  return (
    context.viewer ??
    (context.session
      ? createViewerAccess(context.env, context.session.user)
      : UNAUTHENTICATED_VIEWER)
  );
}

/** No relation-table/cache shortcuts: missing or stale post_media rows cannot grant access. */
async function* currentMediaAccessPostPages(db: DB) {
  let cursor = 0;
  for (;;) {
    const rows = await db
      .select({
        id: PostsTable.id,
        authorId: PostsTable.authorId,
        visibility: PostsTable.visibility,
        passwordHash: PostsTable.passwordHash,
        status: PostsTable.status,
        publishedAt: PostsTable.publishedAt,
        contentJson: PostsTable.contentJson,
        publicContentJson: PostsTable.publicContentJson,
      })
      .from(PostsTable)
      .where(gt(PostsTable.id, cursor))
      .orderBy(asc(PostsTable.id))
      .limit(100);
    if (rows.length > 0) yield rows;
    if (rows.length < 100) return;
    cursor = rows[rows.length - 1].id;
  }
}

export async function getCurrentMediaAccessPosts(
  db: DB,
): Promise<MediaAccessPost[]> {
  const result: MediaAccessPost[] = [];
  for await (const page of currentMediaAccessPostPages(db))
    result.push(...page);
  return result;
}

/** Exact keys use the media index; providers with equivalent key spellings are filtered below. */
function mediaAliasCondition(target: MediaIdentity): SQL | undefined {
  if (target.provider === "r2") {
    return and(
      inArray(MediaTable.provider, ["r2", "r2-native"]),
      eq(MediaTable.key, target.key),
    );
  }
  if (["telegram", "discord", "webdav"].includes(target.provider)) {
    return eq(MediaTable.provider, target.provider);
  }
  return and(
    eq(MediaTable.provider, target.provider),
    eq(MediaTable.key, target.key),
  );
}

export async function getManagedMediaReferences(
  db: DB,
  target?: MediaIdentity,
): Promise<ManagedMediaReference[]> {
  const result: ManagedMediaReference[] = [];
  const targetKey = target ? mediaIdentityKey(target) : null;
  let cursor = 0;
  for (;;) {
    const rows = await db
      .select({
        id: MediaTable.id,
        provider: MediaTable.provider,
        key: MediaTable.key,
        url: MediaTable.url,
      })
      .from(MediaTable)
      .where(
        and(gt(MediaTable.id, cursor), target && mediaAliasCondition(target)),
      )
      .orderBy(asc(MediaTable.id))
      .limit(100);
    for (const row of rows) {
      const identity =
        targetKey && normalizeMediaIdentity(row.provider, row.key);
      if (!targetKey || (identity && mediaIdentityKey(identity) === targetKey))
        result.push(row);
    }
    if (rows.length < 100) return result;
    cursor = rows[rows.length - 1].id;
  }
}

/** Both editable and published bodies remain live references until the Post is removed. */
export async function getCurrentPostMediaKeys(
  context: DbContext,
  keys: readonly string[],
  provider = "r2",
  previousReferences: readonly ManagedMediaReference[] = [],
): Promise<string[]> {
  if (keys.length === 0) return [];
  const [posts, storedReferences, linkedKeys] = await Promise.all([
    getCurrentMediaAccessPosts(context.db),
    getManagedMediaReferences(context.db),
    (async () => {
      const linked: string[] = [];
      for (let offset = 0; offset < keys.length; offset += 80) {
        linked.push(
          ...(await getLinkedMediaKeys(
            context.db,
            keys.slice(offset, offset + 80),
          )),
        );
      }
      return linked;
    })(),
  ]);
  // Path changes still need the old external URL alias during source cleanup,
  // after the persisted Media row already points at its destination.
  const references = [...storedReferences, ...previousReferences];
  const used = new Set<string>();
  for (const record of references) {
    if (!linkedKeys.includes(record.key)) continue;
    const identity = normalizeMediaIdentity(record.provider, record.key);
    if (identity) used.add(mediaIdentityKey(identity));
  }
  const origins = mediaOwnOrigins(context.env);
  for (const post of posts) {
    for (const content of [post.contentJson, post.publicContentJson]) {
      for (const identity of collectManagedMediaReferences(
        content,
        references,
        origins,
      ).keys()) {
        used.add(identity);
      }
    }
  }
  return keys.filter((key) => {
    const identity = normalizeMediaIdentity(provider, key);
    return identity !== null && used.has(mediaIdentityKey(identity));
  });
}

export async function evaluatePostMediaAccess(
  env: Env,
  posts: readonly MediaAccessPost[],
  references: readonly ManagedMediaReference[],
  target: MediaIdentity,
  viewer: ViewerAccess,
  ownOrigins: readonly string[] = [],
  now = new Date(),
): Promise<{ allowed: boolean; associated: boolean }> {
  if (
    (target.provider === "r2" || target.provider === "r2-native") &&
    isPrivateTaskStorageKey(target.key)
  )
    return { allowed: false, associated: false };
  const identityKey = mediaIdentityKey(target);
  const aliases = references.filter((media) => {
    const identity = normalizeMediaIdentity(media.provider, media.key);
    return identity && mediaIdentityKey(identity) === identityKey;
  });
  let associated = false;
  for (const post of posts) {
    const editable = contentReferencesMedia(
      post.contentJson,
      target,
      aliases,
      ownOrigins,
    );
    const published = contentReferencesMedia(
      post.publicContentJson,
      target,
      aliases,
      ownOrigins,
    );
    if (!editable && !published) continue;
    associated = true;
    if (
      viewer.isSuperAdmin ||
      (viewer.userId !== null && viewer.userId === post.authorId)
    ) {
      return { allowed: true, associated: true };
    }
    // A published Post's new editable-only image is still draft material.
    if (
      published &&
      post.status === "published" &&
      post.publishedAt !== null &&
      isPublishDateDue(post.publishedAt, now) &&
      (await canReadPost(env, post, viewer))
    ) {
      return { allowed: true, associated: true };
    }
  }
  // Independent site assets and genuinely non-Post media retain their existing purpose.
  return { allowed: !associated, associated };
}

export async function canReadPostMedia(
  context: MediaAccessContext,
  target: MediaIdentity,
  options?: { ownOrigins?: string[] },
): Promise<{ allowed: boolean; associated: boolean }> {
  if (
    (target.provider === "r2" || target.provider === "r2-native") &&
    isPrivateTaskStorageKey(target.key)
  )
    return { allowed: false, associated: false };
  const references = await getManagedMediaReferences(context.db, target);
  const viewer = mediaViewer(context);
  const origins = mediaOwnOrigins(context.env, options?.ownOrigins);
  const now = new Date();
  let associated = false;
  for await (const posts of currentMediaAccessPostPages(context.db)) {
    const result = await evaluatePostMediaAccess(
      context.env,
      posts,
      references,
      target,
      viewer,
      origins,
      now,
    );
    if (result.allowed && result.associated) return result;
    associated ||= result.associated;
  }
  return { allowed: !associated, associated };
}

/** Call after Post body authorization. Never persist the response-only rewritten JSON. */
export async function rewritePostMediaUrls<T>(
  context: DbContext,
  content: T,
  options?: { ownOrigins?: string[] },
): Promise<T> {
  if (
    content === null ||
    content === undefined ||
    content === "" ||
    (Array.isArray(content) && content.length === 0)
  )
    return content;
  return rewriteManagedMediaUrls(
    content,
    await getManagedMediaReferences(context.db),
    mediaOwnOrigins(context.env, options?.ownOrigins),
  );
}

/** Prevent another admin from laundering a private media URL through a new public Post. */
export async function assertPostMediaReferencesReadable(
  context: MediaAccessContext,
  oldContent: unknown,
  newContent: unknown,
): Promise<boolean> {
  const viewer = mediaViewer(context);
  if (viewer.isSuperAdmin) return true;
  const references = await getManagedMediaReferences(context.db);
  const origins = mediaOwnOrigins(context.env);
  const oldRefs = collectManagedMediaReferences(
    oldContent,
    references,
    origins,
  );
  const nextRefs = collectManagedMediaReferences(
    newContent,
    references,
    origins,
  );
  const added = [...nextRefs].filter(([key]) => !oldRefs.has(key));
  if (added.length === 0) return true;
  const posts = await getCurrentMediaAccessPosts(context.db);
  for (const [, target] of added) {
    if (
      !(
        await evaluatePostMediaAccess(
          context.env,
          posts,
          references,
          target,
          viewer,
          origins,
        )
      ).allowed
    )
      return false;
  }
  return true;
}

export async function filterReadableMediaItems<
  T extends { key: string; provider?: string },
>(
  context: MediaAccessContext,
  items: readonly T[],
  provider = "r2",
): Promise<T[]> {
  const viewer = mediaViewer(context);
  items = items.filter(
    (item) =>
      !(
        ["r2", "r2-native"].includes(item.provider ?? provider) &&
        isPrivateTaskStorageKey(item.key)
      ),
  );
  if (viewer.isSuperAdmin || items.length === 0) return [...items];
  const [posts, references] = await Promise.all([
    getCurrentMediaAccessPosts(context.db),
    getManagedMediaReferences(context.db),
  ]);
  const result: T[] = [];
  const origins = mediaOwnOrigins(context.env);
  for (const item of items) {
    const target = normalizeMediaIdentity(item.provider ?? provider, item.key);
    if (
      target &&
      (
        await evaluatePostMediaAccess(
          context.env,
          posts,
          references,
          target,
          viewer,
          origins,
        )
      ).allowed
    )
      result.push(item);
  }
  return result;
}

export function applyMediaNoStoreHeaders(headers: Headers): void {
  for (const name of [
    "Cache-Control",
    "CDN-Cache-Control",
    "Cloudflare-CDN-Cache-Control",
  ])
    headers.set(name, "private, no-store");
  const vary = new Set(
    (headers.get("Vary") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  vary.add("Cookie");
  vary.add("Accept");
  headers.set("Vary", [...vary].join(", "));
}

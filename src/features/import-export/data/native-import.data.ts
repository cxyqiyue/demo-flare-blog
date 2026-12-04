import { and, sql } from "drizzle-orm";
import {
  buildMediaReferenceWrite,
  compileMediaReferenceSql,
  prepareMediaReferenceStatements,
  recordMediaDeletionAttempt,
  reserveMediaDeletion,
} from "@/features/media/data/media-references.data";
import { getDb } from "@/lib/db";
import type {
  ArchiveComment,
  ArchiveMedia,
  ArchivePost,
} from "../native-archive.schema";
import { ImportValidationError } from "../native-archive.schema";
import { normalizeArchivePublication } from "../utils/archive-public-snapshot";

export interface ImportCheckpoint {
  phase: "reserved" | "completed" | "rolled-back";
  saveToken: string;
  checkpointToken: string;
  postId: number;
  slug: string;
  title: string;
  warnings: string[];
  expectedContent: string | null;
  expectedPublic: string | null;
  authorId: string | null;
  mediaKeys: string[];
  taskId: string;
  entryId: string;
  expectedMetadata: Record<string, unknown>;
}
// Check every reserved Post column, including edits within the same timestamp second.
// Password values are never retained; the reservation requires both to remain absent.
const reservationMetadata = `json_object('title', title, 'slug', slug, 'summary', summary, 'readTime', read_time_in_minutes, 'render', public_content_render_version, 'generation', publication_generation, 'saveToken', save_token, 'publicSlug', public_slug, 'publicSnapshot', public_snapshot_json, 'status', status, 'visibility', visibility, 'passwordHashAbsent', password_hash IS NULL, 'passwordCipherAbsent', password_cipher IS NULL, 'passwordChannel', password_channel, 'passwordHint', password_hint, 'publishedAt', published_at, 'pinnedAt', pinned_at, 'skillId', skill_id, 'createdAt', created_at, 'updatedAt', updated_at)`;
const untouchedReservation = `id = ? AND content_json IS ? AND public_content_json IS ? AND author_id IS ? AND save_token = ? AND ${reservationMetadata} = (SELECT json_extract(progress_json, '$.expectedMetadata') FROM task_progress WHERE task_id = ? AND type = 'import-checkpoint' AND json_extract(progress_json, '$.phase') = 'reserved') AND NOT EXISTS (SELECT 1 FROM post_tags WHERE post_id = posts.id) AND NOT EXISTS (SELECT 1 FROM public_post_tags WHERE post_id = posts.id) AND NOT EXISTS (SELECT 1 FROM post_categories WHERE post_id = posts.id) AND NOT EXISTS (SELECT 1 FROM post_media WHERE post_id = posts.id) AND NOT EXISTS (SELECT 1 FROM comments WHERE post_id = posts.id) AND NOT EXISTS (SELECT 1 FROM page_views WHERE post_id = posts.id) AND NOT EXISTS (SELECT 1 FROM post_revisions WHERE post_id = posts.id)`;
const reservationArgs = (checkpoint: ImportCheckpoint, key: string) => [
  checkpoint.postId,
  checkpoint.expectedContent,
  checkpoint.expectedPublic,
  checkpoint.authorId,
  checkpoint.saveToken,
  key,
];
const referenceDocuments = (post: ArchivePost) => [
  post.contentJson,
  post.publicContentJson,
  post.publicSnapshotJson,
  post.title,
  post.summary,
];
const preparedSql = (
  env: Env,
  query: Parameters<typeof compileMediaReferenceSql>[0],
) => {
  const compiled = compileMediaReferenceSql(query);
  return env.DB.prepare(compiled.sql).bind(...compiled.params);
};
const checkpointKey = (taskId: string, entryId: string) =>
  `restore:${JSON.stringify([taskId, entryId])}`;
const commentKey = (taskId: string, entryId: string, id: number) =>
  `restore-comment:${JSON.stringify([taskId, entryId, id])}`;
const seconds = (value: string | null) =>
  value === null ? null : Math.floor(new Date(value).getTime() / 1000);
const json = (value: unknown) =>
  value === null ? null : JSON.stringify(value);

export async function readImportCheckpoint(
  env: Env,
  taskId: string,
  entryId: string,
): Promise<ImportCheckpoint | null> {
  const row = await env.DB.prepare(
    "SELECT progress_json FROM task_progress WHERE task_id = ? AND type = 'import-checkpoint'",
  )
    .bind(checkpointKey(taskId, entryId))
    .first<{ progress_json: string }>();
  return row ? (JSON.parse(row.progress_json) as ImportCheckpoint) : null;
}

/** Never bind an archive identity to an unverified, ambiguous or banned account. */
export async function resolveArchiveUser(
  env: Env,
  email: string | null,
): Promise<string | null> {
  return email
    ? ((await resolveArchiveUsers(env, [email])).get(
        email.trim().toLowerCase(),
      ) ?? null)
    : null;
}

export async function resolveArchiveUsers(
  env: Env,
  emails: Array<string | null>,
): Promise<Map<string, string | null>> {
  const unique = [
    ...new Set(
      emails
        .filter((value): value is string => !!value)
        .map((value) => value.trim().toLowerCase()),
    ),
  ];
  const resolved = new Map<string, string | null>();
  for (let offset = 0; offset < unique.length; offset += 200) {
    const rows = await env.DB.prepare(
      "SELECT id, lower(trim(email)) AS email, email_verified, banned FROM user WHERE lower(trim(email)) IN (SELECT value FROM json_each(?))",
    )
      .bind(JSON.stringify(unique.slice(offset, offset + 200)))
      .all<{
        id: string;
        email: string;
        email_verified: number;
        banned: number | null;
      }>();
    for (const row of rows.results)
      resolved.set(
        row.email,
        resolved.has(row.email) || row.email_verified !== 1 || row.banned
          ? null
          : row.id,
      );
  }
  return resolved;
}

function jsonChunks(rows: unknown[]): string[] {
  const chunks: string[] = [];
  let chunk: string[] = [];
  let size = 2;
  for (const row of rows) {
    const value = JSON.stringify(row);
    const bytes = new TextEncoder().encode(value).length + 1;
    if (bytes > 1024 * 1024)
      throw new ImportValidationError(
        "Archive relational row size budget exceeded",
      );
    if (chunk.length && (size + bytes > 256 * 1024 || chunk.length >= 500)) {
      chunks.push(`[${chunk.join(",")}]`);
      chunk = [];
      size = 2;
    }
    chunk.push(value);
    size += bytes;
  }
  if (chunk.length) chunks.push(`[${chunk.join(",")}]`);
  return chunks;
}

/** The private reservation, checked references and ownership receipt share one D1 transaction. */
export async function reserveImportPost(
  env: Env,
  taskId: string,
  entryId: string,
  source: ArchivePost,
  authorId: string | null,
  warnings: string[],
  mediaKeys: string[] = [],
): Promise<ImportCheckpoint | null> {
  const prior = await readImportCheckpoint(env, taskId, entryId);
  if (prior) {
    if (prior.phase === "rolled-back")
      throw new ImportValidationError("Import reservation was rolled back");
    return prior;
  }
  const post = normalizeArchivePublication(source);
  const key = checkpointKey(taskId, entryId);
  const saveToken = crypto.randomUUID();
  const expectedContent = json(post.contentJson);
  const expectedPublic = json(post.publicContentJson);
  const checkpoint = {
    phase: "reserved",
    saveToken,
    checkpointToken: crypto.randomUUID(),
    slug: post.slug,
    title: post.title,
    warnings,
    expectedContent,
    expectedPublic,
    authorId,
    mediaKeys,
    taskId,
    entryId,
  };
  const reservation = sql`EXISTS (SELECT 1 FROM posts WHERE save_token = ${saveToken} AND slug = ${post.slug})`;
  const references = await buildMediaReferenceWrite(getDb(env), {
    sourceType: "post",
    sourceId: sql`(SELECT id FROM posts WHERE save_token = ${saveToken} AND slug = ${post.slug})`,
    documents: [
      ...referenceDocuments(post),
      ...mediaKeys.map((key) => `/images/${key}`),
    ],
    guard: reservation,
  });
  const mediaGuard = and(...references.guards)!;
  const available = sql`NOT EXISTS (SELECT 1 FROM posts WHERE slug IN (${post.slug}, ${post.publicSlug ?? post.slug}) OR public_slug IN (${post.slug}, ${post.publicSlug ?? post.slug}))`;
  await env.DB.batch([
    // No reference-bearing strings enter the generated-ID row before its marker exists.
    preparedSql(
      env,
      sql`INSERT INTO posts (title, slug, public_slug, save_token, status, visibility, author_id, created_at, updated_at)
      SELECT '', ${post.slug}, ${post.publicSlug ?? null}, ${saveToken}, 'draft', 'private', ${authorId}, ${seconds(post.createdAt)}, ${seconds(post.updatedAt)}
      WHERE ${available} AND ${mediaGuard} AND NOT EXISTS (SELECT 1 FROM task_progress WHERE task_id = ${key} AND type = 'import-checkpoint')`,
    ),
    ...prepareMediaReferenceStatements(env.DB, references.statements),
    preparedSql(
      env,
      sql`UPDATE posts SET title = ${post.title}, summary = ${post.summary}, content_json = ${expectedContent}, public_content_json = ${expectedPublic}, public_snapshot_json = ${json(post.publicSnapshotJson ?? null)}
      WHERE save_token = ${saveToken} AND slug = ${post.slug} AND ${mediaGuard}`,
    ),
    preparedSql(
      env,
      sql`INSERT INTO task_progress (task_id, type, progress_json)
      SELECT ${key}, 'import-checkpoint', json_set(${JSON.stringify(checkpoint)}, '$.postId', id, '$.expectedMetadata', ${sql.raw(reservationMetadata)})
      FROM posts WHERE save_token = ${saveToken} AND slug = ${post.slug}`,
    ),
  ]);
  const result = await readImportCheckpoint(env, taskId, entryId);
  if (result) return result;
  const occupied = await env.DB.prepare(
    "SELECT id FROM posts WHERE slug IN (?, ?) OR public_slug IN (?, ?)",
  )
    .bind(
      post.slug,
      post.publicSlug ?? post.slug,
      post.slug,
      post.publicSlug ?? post.slug,
    )
    .first();
  if (occupied) return null;
  throw new ImportValidationError(
    "Import media reference changed; no reservation was created",
  );
}

/** All relational data, final visibility and the completed receipt commit atomically. */
export async function commitImportPost(
  env: Env,
  taskId: string,
  entryId: string,
  post: ArchivePost,
  authorId: string | null,
  comments: Array<ArchiveComment & { userId: string | null }>,
  pageViews: Array<{ visitorHash: string; createdAt: string }>,
  media: Array<ArchiveMedia & { targetKey: string }>,
  checkpoint: ImportCheckpoint,
): Promise<void> {
  if (checkpoint.phase === "completed") return;
  if (
    checkpoint.phase !== "reserved" ||
    !checkpoint.saveToken ||
    checkpoint.taskId !== taskId ||
    checkpoint.entryId !== entryId
  )
    throw new ImportValidationError(
      "Import reservation changed; no data was committed",
    );
  post = normalizeArchivePublication(post);
  const statements: D1PreparedStatement[] = [];
  const prepare = (query: string, ...args: unknown[]) =>
    env.DB.prepare(query).bind(...args);
  const key = checkpointKey(taskId, entryId);
  const commitToken = crypto.randomUUID();
  const guardQuery = sql`EXISTS (SELECT 1 FROM task_progress WHERE task_id = ${key} AND type = 'import-checkpoint' AND json_extract(progress_json, '$.phase') = 'committing' AND json_extract(progress_json, '$.commitToken') = ${commitToken})`;
  const references = await buildMediaReferenceWrite(getDb(env), {
    sourceType: "post",
    sourceId: String(checkpoint.postId),
    documents: referenceDocuments(post),
    guard: guardQuery,
  });
  const mediaGuard = compileMediaReferenceSql(and(...references.guards)!);
  // The transient phase belongs to this exact receipt and save, not a same-second row.
  statements.push(
    prepare(
      `UPDATE task_progress SET progress_json = json_set(progress_json, '$.phase', 'committing', '$.commitToken', ?) WHERE task_id = ? AND type = 'import-checkpoint' AND progress_json = ? AND json_extract(progress_json, '$.phase') = 'reserved' AND EXISTS (SELECT 1 FROM posts WHERE ${untouchedReservation}) AND ${mediaGuard.sql}`,
      commitToken,
      key,
      JSON.stringify(checkpoint),
      ...reservationArgs(checkpoint, key),
      ...mediaGuard.params,
    ),
  );
  const guard =
    "EXISTS (SELECT 1 FROM task_progress WHERE task_id = ? AND type = 'import-checkpoint' AND json_extract(progress_json, '$.phase') = 'committing' AND json_extract(progress_json, '$.commitToken') = ?)";
  const guardArgs = [key, commitToken];
  statements.push(
    prepare(
      `INSERT INTO tags (name, created_at) SELECT json_extract(j.value, '$.name'), CAST(strftime('%s', json_extract(j.value, '$.createdAt')) AS INTEGER) FROM json_each(?) j WHERE ${guard} ON CONFLICT(name) DO NOTHING`,
      JSON.stringify([...post.tags, ...(post.publicTags ?? [])]),
      ...guardArgs,
    ),
  );
  const categories = [post.category, post.publicCategory].filter(
    (value) => value !== null,
  );
  statements.push(
    prepare(
      `INSERT INTO categories (name, created_at) SELECT json_extract(j.value, '$.name'), CAST(strftime('%s', json_extract(j.value, '$.createdAt')) AS INTEGER) FROM json_each(?) j WHERE ${guard} ON CONFLICT(name) DO NOTHING`,
      JSON.stringify(categories),
      ...guardArgs,
    ),
  );
  statements.push(
    prepare(
      `INSERT INTO post_tags(post_id, tag_id) SELECT ?, tags.id FROM tags JOIN json_each(?) j ON tags.name = json_extract(j.value, '$.name') WHERE ${guard}`,
      checkpoint.postId,
      JSON.stringify(post.tags),
      ...guardArgs,
    ),
  );
  statements.push(
    prepare(
      `INSERT INTO post_categories(post_id, category_id, public_category_id) SELECT ?, (SELECT id FROM categories WHERE name = ?), (SELECT id FROM categories WHERE name = ?) WHERE ${guard}`,
      checkpoint.postId,
      post.category?.name ?? null,
      post.publicCategory?.name ?? null,
      ...guardArgs,
    ),
  );
  statements.push(
    prepare(
      `INSERT INTO public_post_tags(post_id, tag_id, name, created_at) SELECT ?, tags.id, json_extract(j.value, '$.name'), CAST(strftime('%s', json_extract(j.value, '$.createdAt')) AS INTEGER) FROM json_each(?) j JOIN tags ON tags.name = json_extract(j.value, '$.name') WHERE ${guard}`,
      checkpoint.postId,
      JSON.stringify(post.publicTags ?? []),
      ...guardArgs,
    ),
  );
  for (const chunk of jsonChunks(media)) {
    statements.push(
      prepare(
        `INSERT INTO media(provider, key, url, file_name, mime_type, size_in_bytes, created_at) SELECT 'r2', json_extract(j.value, '$.targetKey'), '/images/' || json_extract(j.value, '$.targetKey'), json_extract(j.value, '$.fileName'), json_extract(j.value, '$.mimeType'), json_extract(j.value, '$.sizeInBytes'), CAST(strftime('%s', json_extract(j.value, '$.createdAt')) AS INTEGER) FROM json_each(?) j WHERE ${guard} ON CONFLICT(key) DO NOTHING`,
        chunk,
        ...guardArgs,
      ),
    );
    statements.push(
      prepare(
        `INSERT INTO post_media(post_id, media_id) SELECT ?, media.id FROM media JOIN json_each(?) j ON media.key = json_extract(j.value, '$.targetKey') WHERE ${guard} ON CONFLICT DO NOTHING`,
        checkpoint.postId,
        chunk,
        ...guardArgs,
      ),
    );
  }
  // Reserve actual SQLite-generated IDs in bounded groups, then resolve all links.
  // No MAX(id) guesses and no separate commits between comments and their receipts.
  const ordered: typeof comments = [];
  const pending = new Map<number, Set<number>>();
  const dependents = new Map<number, typeof comments>();
  for (const comment of comments) {
    const parents = new Set(
      [comment.rootId, comment.replyToCommentId].filter(
        (id): id is number => id !== null,
      ),
    );
    pending.set(comment.id, parents);
    if (!parents.size) ordered.push(comment);
    for (const parent of parents) {
      const children = dependents.get(parent) ?? [];
      children.push(comment);
      dependents.set(parent, children);
    }
  }
  for (let cursor = 0; cursor < ordered.length; cursor++) {
    for (const child of dependents.get(ordered[cursor].id) ?? []) {
      const parents = pending.get(child.id)!;
      parents.delete(ordered[cursor].id);
      if (!parents.size) ordered.push(child);
    }
  }
  if (ordered.length !== comments.length)
    throw new ImportValidationError("Invalid comment import order");
  const commentChunks = jsonChunks(
    ordered.map((comment) => ({
      ...comment,
      receipt: commentKey(taskId, entryId, comment.id),
      rootReceipt:
        comment.rootId === null
          ? null
          : commentKey(taskId, entryId, comment.rootId),
      replyReceipt:
        comment.replyToCommentId === null
          ? null
          : commentKey(taskId, entryId, comment.replyToCommentId),
    })),
  );
  for (const chunk of commentChunks) {
    statements.push(
      prepare(
        `INSERT INTO comments(post_id, content, status, ai_reason, user_id, root_id, reply_to_comment_id, created_at, updated_at) SELECT ?, json_extract(j.value, '$.content'), json_extract(j.value, '$.status'), json_extract(j.value, '$.aiReason'), json_extract(j.value, '$.userId'), NULL, NULL, CAST(strftime('%s', json_extract(j.value, '$.createdAt')) AS INTEGER), CAST(strftime('%s', json_extract(j.value, '$.updatedAt')) AS INTEGER) FROM json_each(?) j WHERE ${guard} ORDER BY CAST(j.key AS INTEGER)`,
        checkpoint.postId,
        chunk,
        ...guardArgs,
      ),
    );
    // changes() belongs to the preceding INSERT; these are its actual generated IDs.
    statements.push(
      prepare(
        `INSERT INTO task_progress(task_id, type, progress_json) SELECT json_extract(j.value, '$.receipt'), 'import-comment', json_object('id', inserted.id) FROM json_each(?) j JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS ordinal FROM (SELECT id FROM comments WHERE post_id = ? ORDER BY id DESC LIMIT changes())) inserted ON inserted.ordinal = CAST(j.key AS INTEGER) WHERE ${guard}`,
        chunk,
        checkpoint.postId,
        ...guardArgs,
      ),
    );
  }
  for (const chunk of commentChunks) {
    statements.push(
      prepare(
        `UPDATE comments SET root_id = (SELECT json_extract(progress_json, '$.id') FROM task_progress WHERE task_id = json_extract(j.value, '$.rootReceipt')), reply_to_comment_id = (SELECT json_extract(progress_json, '$.id') FROM task_progress WHERE task_id = json_extract(j.value, '$.replyReceipt')) FROM json_each(?) j JOIN task_progress own ON own.task_id = json_extract(j.value, '$.receipt') WHERE comments.id = json_extract(own.progress_json, '$.id') AND ${guard}`,
        chunk,
        ...guardArgs,
      ),
    );
  }
  // JSON1 keeps each statement below D1's 100-parameter and value-size limits.
  for (const chunk of jsonChunks(pageViews))
    statements.push(
      prepare(
        `INSERT INTO page_views(post_id, visitor_hash, created_at) SELECT ?, json_extract(j.value, '$.visitorHash'), CAST(strftime('%s', json_extract(j.value, '$.createdAt')) AS INTEGER) FROM json_each(?) j WHERE ${guard}`,
        checkpoint.postId,
        chunk,
        ...guardArgs,
      ),
    );
  const snapshot = post.publicSnapshotJson ?? null;
  statements.push(
    ...prepareMediaReferenceStatements(env.DB, references.statements),
  );
  statements.push(
    prepare(
      `UPDATE posts SET title=?, summary=?, read_time_in_minutes=?, status=?, visibility=?, public_content_render_version=?, password_channel=?, password_hint=?, published_at=?, pinned_at=?, created_at=?, updated_at=?, save_token=?, public_slug=?,
        public_snapshot_json=CASE WHEN ? IS NULL THEN NULL ELSE json_set(?,
          '$.category', json((SELECT json_object('id', id, 'name', name) FROM categories WHERE name = ?)),
          '$.tags', json((SELECT COALESCE(json_group_array(json_object('id', target.id, 'name', json_extract(j.value, '$.name'), 'createdAt', json_extract(j.value, '$.createdAt'))), '[]') FROM json_each(?) j JOIN tags target ON target.name = json_extract(j.value, '$.name')))) END
        WHERE id=? AND ${guard}`,
      post.title,
      post.summary,
      post.readTimeInMinutes,
      post.status,
      authorId ? post.visibility : "private",
      post.publicContentRenderVersion,
      post.passwordChannel,
      post.passwordHint,
      seconds(post.publishedAt),
      seconds(post.pinnedAt),
      seconds(post.createdAt),
      seconds(post.updatedAt),
      crypto.randomUUID(),
      post.publicSlug ?? null,
      json(snapshot),
      json(snapshot),
      snapshot?.category?.name ?? null,
      JSON.stringify(snapshot?.tags ?? []),
      checkpoint.postId,
      ...guardArgs,
    ),
  );
  statements.push(
    prepare(
      "UPDATE task_progress SET progress_json = CASE WHEN changes() = 1 THEN json_set(progress_json, '$.phase', 'completed') ELSE json('Import reservation changed') END, updated_at = unixepoch() WHERE task_id = ? AND type = 'import-checkpoint' AND json_extract(progress_json, '$.phase') = 'committing' AND json_extract(progress_json, '$.commitToken') = ?",
      ...guardArgs,
    ),
  );
  await env.DB.batch(statements);
  const result = await readImportCheckpoint(env, taskId, entryId);
  if (
    result?.phase !== "completed" ||
    result.checkpointToken !== checkpoint.checkpointToken
  )
    throw new ImportValidationError(
      "Import reservation changed; no data was committed",
    );
}

/** Delete only an untouched reservation and its pins in the same CAS-protected transaction. */
export async function rollbackImportReservation(
  env: Env,
  taskId: string,
  entryId: string,
): Promise<boolean> {
  const checkpoint = await readImportCheckpoint(env, taskId, entryId);
  if (!checkpoint || checkpoint.phase === "completed") return false;
  if (checkpoint.phase === "rolled-back") return true;
  if (!checkpoint.saveToken) return false;
  const key = checkpointKey(taskId, entryId);
  const receipt =
    "EXISTS (SELECT 1 FROM task_progress WHERE task_id = ? AND type = 'import-checkpoint' AND progress_json = ?)";
  const target = `EXISTS (SELECT 1 FROM posts WHERE ${untouchedReservation}) AND ${receipt}`;
  const args = [
    ...reservationArgs(checkpoint, key),
    key,
    JSON.stringify(checkpoint),
  ];
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM media_references WHERE source_type = 'post' AND source_id = ? AND ${target}`,
    ).bind(String(checkpoint.postId), ...args),
    env.DB.prepare(
      `DELETE FROM media_reference_sources WHERE source_type = 'post' AND source_id = ? AND ${target}`,
    ).bind(String(checkpoint.postId), ...args),
    env.DB.prepare(
      `DELETE FROM posts WHERE ${untouchedReservation} AND ${receipt}`,
    ).bind(...args),
    env.DB.prepare(
      "UPDATE task_progress SET progress_json = json_set(progress_json, '$.phase', 'rolled-back'), updated_at = unixepoch() WHERE task_id = ? AND type = 'import-checkpoint' AND progress_json = ? AND (changes() = 1 OR NOT EXISTS (SELECT 1 FROM posts WHERE id = ?))",
    ).bind(key, JSON.stringify(checkpoint), checkpoint.postId),
  ]);
  const result = await readImportCheckpoint(env, taskId, entryId);
  return (
    result?.phase === "rolled-back" &&
    result.checkpointToken === checkpoint.checkpointToken
  );
}

export async function cleanupIncompleteImports(
  env: Env,
  taskId: string,
): Promise<void> {
  const rows = await env.DB.prepare(
    "SELECT progress_json FROM task_progress WHERE type = 'import-checkpoint' AND json_extract(progress_json, '$.taskId') = ? AND json_extract(progress_json, '$.phase') IN ('reserved', 'rolled-back')",
  )
    .bind(taskId)
    .all<{ progress_json: string }>();
  const db = getDb(env);
  for (const row of rows.results) {
    const checkpoint = JSON.parse(row.progress_json) as ImportCheckpoint;
    if (!(await rollbackImportReservation(env, taskId, checkpoint.entryId)))
      continue;
    const current = await readImportCheckpoint(env, taskId, checkpoint.entryId);
    if (
      current?.checkpointToken !== checkpoint.checkpointToken ||
      current.phase !== "rolled-back"
    )
      continue;
    const entry = [...new TextEncoder().encode(checkpoint.entryId)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    for (const key of checkpoint.mediaKeys) {
      if (!key.startsWith(`restored/${taskId}/${entry}/`))
        throw new ImportValidationError("Import cleanup ownership mismatch");
      // Reserving deletion before remote I/O also protects a key adopted by another Post.
      const { reservation } = await reserveMediaDeletion(db, {
        provider: "r2",
        key,
        url: `/images/${key}`,
      });
      if (!reservation) continue;
      // An already-started put can finish after rollback; repeated cleanup remains idempotent.
      try {
        await env.R2.delete(key);
        await recordMediaDeletionAttempt(db, reservation, "done", null);
      } catch (error) {
        await recordMediaDeletionAttempt(
          db,
          reservation,
          "pending",
          "Import cleanup failed",
        );
        throw error;
      }
    }
  }
}

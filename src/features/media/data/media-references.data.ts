import { and, eq, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { MediaTable } from "@/lib/db/schema/media.table";
import {
  type MediaDeletionLedger,
  MediaDeletionLedgerTable,
  MediaReferenceSourcesTable,
  MediaReferenceStateTable,
  MediaReferencesTable,
} from "@/lib/db/schema/media-references.table";
import {
  collectMediaReferenceRows,
  collectReferenceStrings,
  type MediaReferenceSourceType,
  normalizeReferenceDocuments,
  telegramMessageId,
} from "../utils/media-references";
import {
  directMediaUrlKey,
  type ManagedMediaReference,
  mediaIdentityKey,
  normalizeMediaIdentity,
} from "../utils/post-media-access";

export type MediaReferenceWriteInput = {
  sourceType: MediaReferenceSourceType | "avatar-proposal";
  sourceId: string | SQL;
  documents: unknown[];
  guard: SQL;
  ownOrigins?: readonly string[];
};

export async function getMediaReferenceAliases(
  db: DB,
): Promise<ManagedMediaReference[]> {
  const [media, deleted] = await Promise.all([
    db
      .select({
        provider: MediaTable.provider,
        key: MediaTable.key,
        url: MediaTable.url,
      })
      .from(MediaTable),
    db
      .select({
        provider: MediaDeletionLedgerTable.provider,
        key: MediaDeletionLedgerTable.objectKey,
        url: MediaDeletionLedgerTable.url,
      })
      .from(MediaDeletionLedgerTable),
  ]);
  return [...media, ...deleted];
}

function tombstoneGuard(
  rows: ReturnType<typeof collectMediaReferenceRows>,
): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${MediaDeletionLedgerTable} AS tombstone
    JOIN json_each(${JSON.stringify(rows)}) AS candidate ON (
      (tombstone.provider = json_extract(candidate.value, '$.provider') AND (
        tombstone.key = json_extract(candidate.value, '$.key')
        OR (tombstone.provider = 'discord' AND
          tombstone.key = substr(json_extract(candidate.value, '$.key'), 1, instr(json_extract(candidate.value, '$.key') || ':', ':') - 1))
      ))
      OR (tombstone.provider = 'telegram' AND tombstone.message_id = json_extract(candidate.value, '$.key') AND json_extract(candidate.value, '$.provider') = '__telegram_message')
      OR (tombstone.url_key IS NOT NULL AND tombstone.url_key = json_extract(candidate.value, '$.urlKey'))
    )
  )`;
}

/** Run these statements BEFORE the source write, in its SAME D1 batch and CAS guard. */
export async function buildMediaReferenceWrite(
  db: DB,
  input: MediaReferenceWriteInput,
): Promise<{ guards: SQL[]; statements: BatchItem<"sqlite">[] }> {
  const documents = normalizeReferenceDocuments(input.documents);
  const refs = collectMediaReferenceRows(
    documents,
    await getMediaReferenceAliases(db),
    input.ownOrigins,
  );
  const guards = [tombstoneGuard(refs)];
  const guard = and(input.guard, ...guards)!;
  const stringsJson = JSON.stringify(collectReferenceStrings(documents));
  const statements: BatchItem<"sqlite">[] = [
    db
      .delete(MediaReferencesTable)
      .where(
        and(
          eq(MediaReferencesTable.sourceType, input.sourceType),
          eq(MediaReferencesTable.sourceId, input.sourceId),
          guard,
        ),
      ),
    db.insert(MediaReferencesTable).select(sql`
      SELECT ${input.sourceType}, CAST(${input.sourceId} AS text),
        json_extract(value, '$.provider'), json_extract(value, '$.key'), json_extract(value, '$.urlKey')
      FROM json_each(${JSON.stringify(refs)}) WHERE ${guard}
    `),
    db
      .insert(MediaReferenceSourcesTable)
      .select(sql`
      SELECT ${input.sourceType}, CAST(${input.sourceId} AS text), ${stringsJson},
        (SELECT source_epoch FROM media_reference_state WHERE id = 1)
      WHERE ${guard}
    `)
      .onConflictDoUpdate({
        target: [
          MediaReferenceSourcesTable.sourceType,
          MediaReferenceSourcesTable.sourceId,
        ],
        set: {
          stringsJson,
          checkedEpoch: sql`(SELECT source_epoch FROM media_reference_state WHERE id = 1)`,
        },
        setWhere: guard,
      }),
  ];
  return { guards, statements };
}

export function buildMediaReferenceDelete(
  db: DB,
  input: Pick<MediaReferenceWriteInput, "sourceType" | "sourceId" | "guard">,
): BatchItem<"sqlite">[] {
  return [
    db
      .delete(MediaReferencesTable)
      .where(
        and(
          eq(MediaReferencesTable.sourceType, input.sourceType),
          eq(MediaReferencesTable.sourceId, input.sourceId),
          input.guard,
        ),
      ),
    db
      .delete(MediaReferenceSourcesTable)
      .where(
        and(
          eq(MediaReferenceSourcesTable.sourceType, input.sourceType),
          eq(MediaReferenceSourcesTable.sourceId, input.sourceId),
          input.guard,
        ),
      ),
  ];
}

/** Auth callbacks cannot share Better Auth's transaction: retain a conservative proposal pin. */
export async function prepareAvatarReferenceWrite(
  db: DB,
  userId: string,
  image: string | null | undefined,
  ownOrigins: readonly string[] = [],
): Promise<boolean> {
  if (image === undefined) return true;
  const prepared = await buildMediaReferenceWrite(db, {
    sourceType: "avatar-proposal",
    sourceId: userId,
    documents: [image],
    guard: sql`1`,
    ownOrigins,
  });
  const check = db
    .select({
      allowed: sql<number>`CASE WHEN ${and(...prepared.guards)} THEN 1 ELSE 0 END`,
    })
    .from(MediaReferenceStateTable)
    .where(eq(MediaReferenceStateTable.id, 1));
  const results = await db.batch([check, ...prepared.statements]);
  return results[0][0]?.allowed === 1;
}

/** Raw-D1 imports use the same builders, parameters, and transaction as their source write. */
export function prepareMediaReferenceStatements(
  binding: D1Database,
  statements: BatchItem<"sqlite">[],
): D1PreparedStatement[] {
  return statements.map((statement) => {
    const query = (
      statement as unknown as { toSQL(): { sql: string; params: unknown[] } }
    ).toSQL();
    return binding.prepare(query.sql).bind(...query.params);
  });
}

export function compileMediaReferenceSql(query: SQL) {
  return new SQLiteAsyncDialect().sqlToQuery(query);
}

export type ReferenceSource = {
  sourceType: MediaReferenceWriteInput["sourceType"];
  sourceId: string;
  documents: unknown[];
};

/** Full source scans cover legacy/imported rows even when their old relation table is empty. */
export async function readMediaReferenceSources(
  db: DB,
): Promise<ReferenceSource[]> {
  const sourceQuery = (query: SQL) =>
    db
      .select({
        sourceType: sql<ReferenceSource["sourceType"]>`sourceType`,
        sourceId: sql<string>`sourceId`,
        documents: sql<string>`documents`,
      })
      .from(sql`(${query})`);
  // D1 rejects the eight-source compound SELECT. Separate statements in one
  // read batch keep every source in the same snapshot without UNION limits.
  const sources = await db.batch([
    sourceQuery(sql`
      SELECT 'post' AS sourceType, CAST(id AS text) AS sourceId,
        json_array(content_json, public_content_json, public_snapshot_json, title, summary) AS documents FROM posts
    `),
    sourceQuery(sql`
      SELECT 'revision' AS sourceType, CAST(post_id AS text) || ':' || snapshot_hash || ':' || reason AS sourceId,
        json_array(snapshot_json) AS documents FROM post_revisions
    `),
    sourceQuery(sql`
      SELECT 'moment' AS sourceType, CAST(id AS text) AS sourceId,
        json_array(content, images, video_url) AS documents FROM moments
    `),
    sourceQuery(sql`
      SELECT 'config' AS sourceType, 'global' AS sourceId, json_array(config_json) AS documents FROM system_config
    `),
    sourceQuery(sql`
      SELECT 'avatar' AS sourceType, id AS sourceId, json_array(image) AS documents FROM user WHERE image IS NOT NULL
    `),
    sourceQuery(sql`
      SELECT 'about' AS sourceType, 'global' AS sourceId, json_array(title, markdown) AS documents FROM about_article
    `),
    sourceQuery(sql`
      SELECT 'post' AS sourceType, CAST(posts.id AS text) AS sourceId, json_array('/images/' || media_key.value) AS documents
        FROM task_progress AS receipt
        JOIN posts ON posts.id = json_extract(receipt.progress_json, '$.postId')
          AND posts.save_token = json_extract(receipt.progress_json, '$.saveToken')
          AND posts.author_id IS json_extract(receipt.progress_json, '$.authorId')
        JOIN json_each(receipt.progress_json, '$.mediaKeys') AS media_key
        WHERE receipt.type = 'import-checkpoint' AND json_valid(receipt.progress_json)
          AND json_extract(receipt.progress_json, '$.phase') IN ('reserved', 'committing')
          AND media_key.type = 'text'
    `),
    sourceQuery(sql`
      SELECT 'avatar-proposal' AS sourceType, source_id AS sourceId, strings_json AS documents
        FROM media_reference_sources WHERE source_type = 'avatar-proposal'
    `),
  ]);
  return sources.flat().map((source) => ({
    ...source,
    documents: normalizeReferenceDocuments(
      JSON.parse(source.documents) as unknown[],
    ),
  }));
}

/** Backfill is epoch-CAS protected; racing legacy writes force a fresh scan instead of a false unused result. */
export async function refreshMediaReferences(
  db: DB,
  ownOrigins: readonly string[] = [],
): Promise<number | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await db.get<{ sourceEpoch: number }>(
      sql`SELECT source_epoch AS sourceEpoch FROM media_reference_state WHERE id = 1`,
    );
    if (!state) throw new Error("MEDIA_REFERENCE_SCHEMA_REQUIRED");
    const [sources, aliases, legacy] = await Promise.all([
      readMediaReferenceSources(db),
      getMediaReferenceAliases(db),
      db.all<{ postId: number; provider: string; key: string }>(sql`
        SELECT post_media.post_id AS postId, media.provider, media.key
        FROM post_media JOIN media ON media.id = post_media.media_id JOIN posts ON posts.id = post_media.post_id
      `),
    ]);
    const uniqueSources = new Map<string, ReferenceSource>();
    for (const source of sources) {
      const key = JSON.stringify([source.sourceType, source.sourceId]);
      const previous = uniqueSources.get(key);
      uniqueSources.set(
        key,
        previous
          ? {
              ...source,
              documents: [...previous.documents, ...source.documents],
            }
          : source,
      );
    }
    const rows = [...uniqueSources.values()]
      .filter((source) => source.sourceType !== "avatar-proposal")
      .flatMap((source) =>
        collectMediaReferenceRows(source.documents, aliases, ownOrigins).map(
          (ref) => ({
            sourceType: source.sourceType,
            sourceId: source.sourceId,
            ...ref,
          }),
        ),
      );
    for (const relation of legacy) {
      const identity = normalizeMediaIdentity(relation.provider, relation.key);
      if (identity)
        rows.push({
          sourceType: "post",
          sourceId: String(relation.postId),
          ...identity,
          urlKey: null,
        });
      const message = telegramMessageId(relation.provider, relation.key);
      if (message)
        rows.push({
          sourceType: "post",
          sourceId: String(relation.postId),
          provider: "__telegram_message",
          key: message,
          urlKey: null,
        });
    }
    const markers = [...uniqueSources.values()]
      .filter((source) => source.sourceType !== "avatar-proposal")
      .map((source) => ({
        sourceType: source.sourceType,
        sourceId: source.sourceId,
        stringsJson: JSON.stringify(collectReferenceStrings(source.documents)),
      }));
    const guard = sql`(SELECT source_epoch FROM media_reference_state WHERE id = 1) = ${state.sourceEpoch}`;
    const result = await db.batch([
      db
        .delete(MediaReferencesTable)
        .where(and(guard, sql`source_type != 'avatar-proposal'`)),
      db
        .insert(MediaReferencesTable)
        .select(sql`
        SELECT DISTINCT json_extract(value, '$.sourceType'), json_extract(value, '$.sourceId'), json_extract(value, '$.provider'), json_extract(value, '$.key'), json_extract(value, '$.urlKey')
        FROM json_each(${JSON.stringify(rows)}) WHERE ${guard}
      `)
        .onConflictDoNothing(),
      db
        .delete(MediaReferenceSourcesTable)
        .where(and(guard, sql`source_type != 'avatar-proposal'`)),
      // Scan markers never authorize a source write. Only same-batch validation does.
      db
        .insert(MediaReferenceSourcesTable)
        .select(sql`
        SELECT json_extract(value, '$.sourceType'), json_extract(value, '$.sourceId'), json_extract(value, '$.stringsJson'), -1
        FROM json_each(${JSON.stringify(markers)}) WHERE ${guard}
      `),
      db
        .update(MediaReferenceStateTable)
        .set({ scannedEpoch: state.sourceEpoch })
        .where(and(eq(MediaReferenceStateTable.id, 1), guard))
        .returning({ epoch: MediaReferenceStateTable.scannedEpoch }),
    ]);
    if (result[4].length === 1) return state.sourceEpoch;
  }
  return null;
}

export async function getMediaDeletion(
  db: DB,
  provider: string,
  key: string,
): Promise<MediaDeletionLedger | undefined> {
  const identity = normalizeMediaIdentity(provider, key);
  if (!identity) return undefined;
  if (identity.provider === "discord")
    identity.key = identity.key.split(":")[0];
  return db
    .select()
    .from(MediaDeletionLedgerTable)
    .where(
      and(
        eq(MediaDeletionLedgerTable.provider, identity.provider),
        eq(MediaDeletionLedgerTable.key, identity.key),
      ),
    )
    .get();
}

export async function getMediaReferenceKeys(
  db: DB,
  keys: readonly string[],
  provider = "r2",
  ownOrigins: readonly string[] = [],
  extraAliases: readonly ManagedMediaReference[] = [],
): Promise<string[]> {
  if (!keys.length) return [];
  const [sources, aliases] = await Promise.all([
    readMediaReferenceSources(db),
    getMediaReferenceAliases(db),
  ]);
  const used = new Set<string>();
  for (const source of sources)
    for (const ref of collectMediaReferenceRows(
      source.documents,
      [...aliases, ...extraAliases],
      ownOrigins,
    ))
      used.add(mediaIdentityKey(ref));
  const relations = await db.all<{ provider: string; key: string }>(
    sql`SELECT media.provider, media.key FROM post_media JOIN media ON media.id = post_media.media_id`,
  );
  for (const ref of relations) {
    const identity = normalizeMediaIdentity(ref.provider, ref.key);
    if (identity) used.add(mediaIdentityKey(identity));
    const message = telegramMessageId(ref.provider, ref.key);
    if (message)
      used.add(
        mediaIdentityKey({ provider: "__telegram_message", key: message }),
      );
  }
  return keys.filter((key) => {
    const identity = normalizeMediaIdentity(provider, key);
    if (!identity) return true;
    if (used.has(mediaIdentityKey(identity))) return true;
    if (
      identity.provider === "discord" &&
      [...used].some((item) => {
        const [p, k] = JSON.parse(item) as [string, string];
        return (
          p === "discord" && k.split(":")[0] === identity.key.split(":")[0]
        );
      })
    )
      return true;
    const message = telegramMessageId(provider, key);
    if (
      message &&
      used.has(
        mediaIdentityKey({ provider: "__telegram_message", key: message }),
      )
    )
      return true;
    return [...aliases, ...extraAliases].some((alias) => {
      const item = normalizeMediaIdentity(alias.provider, alias.key);
      const urlKey = directMediaUrlKey(alias.url);
      return (
        item &&
        mediaIdentityKey(item) === mediaIdentityKey(identity) &&
        urlKey &&
        used.has(mediaIdentityKey({ provider: "__url", key: urlKey }))
      );
    });
  });
}

/** The INSERT itself tests the stable backfill AND refs; remote I/O starts only after it commits. */
export async function reserveMediaDeletion(
  db: DB,
  input: {
    provider: string;
    key: string;
    url: string;
    version?: string;
    remoteIdentity?: string;
    mediaId?: number;
    operation?: "delete" | "move";
    ownOrigins?: readonly string[];
    sourceGuard?: SQL;
    targetKey?: string;
    targetUrl?: string;
  },
): Promise<{
  reservation?: MediaDeletionLedger;
  reason?: "MEDIA_IN_USE" | "MEDIA_CHANGED" | "MEDIA_INVALID_KEY";
}> {
  const identity = normalizeMediaIdentity(input.provider, input.key);
  if (!identity) return { reason: "MEDIA_INVALID_KEY" };
  if (identity.provider === "discord")
    identity.key = identity.key.split(":")[0];
  const messageId =
    telegramMessageId(input.provider, input.key) ??
    (identity.provider === "discord" ? identity.key : null);
  const compatible = (entry: MediaDeletionLedger) =>
    entry.operation === (input.operation ?? "delete") &&
    entry.objectKey === input.key &&
    entry.url === input.url &&
    entry.mediaId === (input.mediaId ?? null) &&
    entry.targetKey === (input.targetKey ?? null) &&
    entry.targetUrl === (input.targetUrl ?? null) &&
    entry.remoteIdentity === (input.remoteIdentity ?? null);
  // Use the ORIGINAL key here: canonical Telegram fileIds are not input handles.
  const existing = await getMediaDeletion(db, input.provider, input.key);
  if (existing)
    return compatible(existing)
      ? { reservation: existing }
      : { reason: "MEDIA_CHANGED" };
  for (let attempt = 0; attempt < 4; attempt++) {
    const epoch = await refreshMediaReferences(db, input.ownOrigins);
    if (epoch === null) continue;
    const urlKey = directMediaUrlKey(input.url);
    const rows = await db
      .insert(MediaDeletionLedgerTable)
      .select(sql`
      SELECT ${identity.provider}, ${identity.key}, ${input.key}, ${input.url}, ${urlKey},
        ${input.operation ?? "delete"}, 'pending', ${input.version ?? null}, ${input.remoteIdentity ?? null}, ${input.mediaId ?? null},
        ${messageId}, ${input.targetKey ?? null}, ${input.targetUrl ?? null}, 0, NULL
      WHERE (SELECT source_epoch FROM media_reference_state WHERE id = 1) = ${epoch}
        AND (${input.sourceGuard ?? sql`1`})
        AND NOT EXISTS (
          SELECT 1 FROM media_references WHERE (
            provider = ${identity.provider} AND (key = ${identity.key} OR (${identity.provider} = 'discord' AND substr(key, 1, instr(key || ':', ':') - 1) = ${identity.key}))
          ) OR (${urlKey} IS NOT NULL AND url_key = ${urlKey})
            OR (${identity.provider} = 'telegram' AND provider = '__telegram_message' AND key = ${messageId})
        )
        AND NOT EXISTS (SELECT 1 FROM media_deletion_ledger WHERE provider = ${identity.provider} AND message_id IS NOT NULL AND message_id = ${messageId})
    `)
      .onConflictDoNothing()
      .returning();
    if (rows[0]) return { reservation: rows[0] };
    const raced = await getMediaDeletion(db, input.provider, input.key);
    if (raced)
      return compatible(raced)
        ? { reservation: raced }
        : { reason: "MEDIA_CHANGED" };
    const currentEpoch = await db.get<{ epoch: number }>(
      sql`SELECT source_epoch AS epoch FROM media_reference_state WHERE id = 1`,
    );
    if (currentEpoch?.epoch !== epoch) continue;
    const used = await getMediaReferenceKeys(
      db,
      [input.key],
      input.provider,
      input.ownOrigins,
      [{ provider: input.provider, key: input.key, url: input.url }],
    );
    return { reason: used.length ? "MEDIA_IN_USE" : "MEDIA_CHANGED" };
  }
  return { reason: "MEDIA_CHANGED" };
}

export async function recordMediaDeletionAttempt(
  db: DB,
  reservation: MediaDeletionLedger,
  state: MediaDeletionLedger["state"],
  error: string | null,
) {
  await db
    .update(MediaDeletionLedgerTable)
    .set({
      state,
      lastError: error,
      attempts: sql`${MediaDeletionLedgerTable.attempts} + 1`,
    })
    .where(
      and(
        eq(MediaDeletionLedgerTable.provider, reservation.provider),
        eq(MediaDeletionLedgerTable.key, reservation.key),
      ),
    );
}

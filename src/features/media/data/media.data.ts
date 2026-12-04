import type { SQL } from "drizzle-orm";
import { and, desc, eq, inArray, lt, sql, sum } from "drizzle-orm";
import { escapeLikeString } from "@/features/media/data/helper";
import { MediaTable } from "@/lib/db/schema";
import { getMediaReferenceKeys } from "./media-references.data";

export type Media = typeof MediaTable.$inferSelect;

function mediaProviderCondition(provider: string): SQL {
  return provider === "r2" || provider === "r2-native"
    ? inArray(MediaTable.provider, ["r2", "r2-native"])
    : eq(MediaTable.provider, provider);
}

export async function insertMedia(
  db: DB,
  data: typeof MediaTable.$inferInsert,
): Promise<Media> {
  const [inserted] = await db.insert(MediaTable).values(data).returning();
  return inserted;
}

export async function deleteMedia(db: DB, key: string) {
  await db.delete(MediaTable).where(eq(MediaTable.key, key));
}

export async function updateMediaName(db: DB, key: string, name: string) {
  await db
    .update(MediaTable)
    .set({ fileName: name })
    .where(eq(MediaTable.key, key));
}

export async function getMediaByKey(
  db: DB,
  key: string,
): Promise<Media | undefined> {
  const [row] = await db
    .select()
    .from(MediaTable)
    .where(eq(MediaTable.key, key))
    .limit(1);
  return row;
}

export async function updateMediaKeyAndName(
  db: DB,
  oldKey: string,
  newKey: string,
  fileName: string,
  url: string,
) {
  await db
    .update(MediaTable)
    .set({ key: newKey, fileName, url })
    .where(eq(MediaTable.key, oldKey));
}

/** A competing move/rename must not commit against an obsolete source row. */
export async function updateMediaPathIfUnchanged(
  db: DB,
  source: Media,
  target: { key: string; fileName: string; url: string },
): Promise<boolean> {
  const rows = await db
    .update(MediaTable)
    .set(target)
    .where(
      and(
        eq(MediaTable.id, source.id),
        eq(MediaTable.key, source.key),
        eq(MediaTable.provider, source.provider),
        eq(MediaTable.url, source.url),
        eq(MediaTable.fileName, source.fileName),
        sql`${MediaTable.providerIdentity} IS ${source.providerIdentity}`,
        sql`NOT EXISTS (SELECT 1 FROM media_deletion_ledger WHERE object_key = ${source.key}
          AND provider = ${source.provider === "r2-native" ? "r2" : source.provider}
          AND (operation != 'move' OR media_id IS NOT ${source.id} OR target_key IS NOT ${target.key} OR target_url IS NOT ${target.url}))`,
      ),
    )
    .returning({ id: MediaTable.id });
  return rows.length === 1;
}

/** One SQLite statement commits a folder's tracked rows, or none after drift. */
export async function updateMediaPathsIfUnchanged(
  db: DB,
  changes: Array<{ source: Media; target: { key: string; url: string } }>,
): Promise<boolean> {
  if (!changes.length) return true;
  if (new Set(changes.map(({ source }) => source.id)).size !== changes.length)
    return false;
  // One JSON parameter avoids D1's bind limit. Materialize the source guard
  // before UPDATE so later rows cannot observe earlier rows' rewritten keys.
  const rows = await db.all<{ id: number }>(sql`
    WITH changes AS MATERIALIZED (SELECT value FROM json_each(${JSON.stringify(changes)})),
    valid AS MATERIALIZED (
      SELECT NOT EXISTS (
        SELECT 1 FROM changes AS change
        LEFT JOIN ${MediaTable} AS current ON current.id = json_extract(change.value, '$.source.id')
        WHERE current.id IS NULL
          OR current.key IS NOT json_extract(change.value, '$.source.key')
          OR current.provider IS NOT json_extract(change.value, '$.source.provider')
          OR current.url IS NOT json_extract(change.value, '$.source.url')
          OR current.file_name IS NOT json_extract(change.value, '$.source.fileName')
          OR current.provider_identity IS NOT json_extract(change.value, '$.source.providerIdentity')
          OR EXISTS (SELECT 1 FROM media_deletion_ledger AS tombstone WHERE tombstone.object_key = current.key
            AND tombstone.provider = CASE WHEN current.provider = 'r2-native' THEN 'r2' ELSE current.provider END
            AND (tombstone.operation != 'move' OR tombstone.media_id IS NOT current.id
              OR tombstone.target_key IS NOT json_extract(change.value, '$.target.key')
              OR tombstone.target_url IS NOT json_extract(change.value, '$.target.url')))
      ) AS unchanged
    )
    UPDATE ${MediaTable}
    SET key = (SELECT json_extract(value, '$.target.key') FROM changes WHERE json_extract(value, '$.source.id') = media.id),
        url = (SELECT json_extract(value, '$.target.url') FROM changes WHERE json_extract(value, '$.source.id') = media.id)
    WHERE id IN (SELECT json_extract(value, '$.source.id') FROM changes)
      AND (SELECT unchanged FROM valid)
    RETURNING id
  `);
  return rows.length === changes.length;
}

export async function updateMediaKeyAndUrl(
  db: DB,
  oldKey: string,
  newKey: string,
  url: string,
) {
  await db
    .update(MediaTable)
    .set({ key: newKey, url })
    .where(eq(MediaTable.key, oldKey));
}

/**
 * Return every media record whose key starts with `prefix`
 * (e.g. all files inside a renamed folder).
 */
export async function getMediaByKeyPrefix(
  db: DB,
  prefix: string,
  provider = "r2",
): Promise<Array<Media>> {
  if (!prefix) return [];
  return await db
    .select()
    .from(MediaTable)
    .where(
      and(
        mediaProviderCondition(provider),
        sql`substr(${MediaTable.key}, 1, ${prefix.length}) = ${prefix}`,
      ),
    );
}

const DEFAULT_PAGE_SIZE = 20;

/**
 * 获取媒体列表 (Cursor-based pagination)
 * @param cursor - 上一页最后一条记录的 id，用于分页
 * @param limit - 每页数量
 * @param search - 搜索文件名
 * @param unusedOnly - 是否只显示未被引用的媒体
 */
export async function getMediaList(
  db: DB,
  options?: {
    cursor?: number;
    limit?: number;
    search?: string;
    unusedOnly?: boolean;
    ownOrigins?: readonly string[];
  },
): Promise<{ items: Array<Media>; nextCursor: number | null }> {
  const {
    cursor,
    limit = DEFAULT_PAGE_SIZE,
    search,
    unusedOnly,
  } = options ?? {};

  // 构建条件
  const conditions: Array<SQL> = [];
  if (cursor) {
    conditions.push(lt(MediaTable.id, cursor));
  }
  if (search) {
    const pattern = `%${escapeLikeString(search)}%`;
    conditions.push(sql`${MediaTable.fileName} LIKE ${pattern} ESCAPE '\\'`);
  }

  // 基础查询
  const baseQuery = db.select().from(MediaTable).$dynamic();

  if (unusedOnly) {
    const candidates = await baseQuery
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(MediaTable.id));
    const used = new Set<number>();
    for (const provider of new Set(candidates.map((item) => item.provider))) {
      const records = candidates.filter((item) => item.provider === provider);
      const keys = new Set(
        await getMediaReferenceKeys(
          db,
          records.map((item) => item.key),
          provider,
          options?.ownOrigins,
        ),
      );
      for (const item of records) if (keys.has(item.key)) used.add(item.id);
    }
    const items = candidates
      .filter((item) => !used.has(item.id))
      .slice(0, limit + 1);
    const hasMore = items.length > limit;
    if (hasMore) items.pop();
    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
  }

  // 常规查询
  const items = await baseQuery
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(MediaTable.id))
    .limit(limit + 1);

  // 判断是否有下一页
  const hasMore = items.length > limit;
  if (hasMore) {
    items.pop(); // 移除多取的一条
  }

  const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;

  return { items, nextCursor };
}

export async function getTotalMediaSize(db: DB) {
  const [result] = await db
    .select({ total: sum(MediaTable.sizeInBytes) })
    .from(MediaTable);

  return Number(result.total ?? 0);
}

export async function getMediaByKeys(
  db: DB,
  keys: string[],
): Promise<Array<Media>> {
  if (keys.length === 0) return [];
  return await db
    .select()
    .from(MediaTable)
    .where(inArray(MediaTable.key, keys));
}

export async function getMediaByProvider(
  db: DB,
  provider: string,
  options?: { limit?: number; search?: string; cursor?: number },
): Promise<{ items: Array<Media>; nextCursor: number | null }> {
  const { limit = 50, search, cursor } = options ?? {};
  const conditions: Array<SQL> = [mediaProviderCondition(provider)];
  if (cursor) {
    conditions.push(lt(MediaTable.id, cursor));
  }
  if (search) {
    const pattern = `%${escapeLikeString(search)}%`;
    conditions.push(sql`${MediaTable.fileName} LIKE ${pattern} ESCAPE '\\'`);
  }

  const items = await db
    .select()
    .from(MediaTable)
    .where(and(...conditions))
    .orderBy(desc(MediaTable.id))
    .limit(limit + 1);

  const hasMore = items.length > limit;
  if (hasMore) {
    items.pop();
  }
  const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;

  return { items, nextCursor };
}

export async function deleteMediaByKeys(
  db: DB,
  keys: string[],
  provider?: string,
) {
  if (keys.length === 0) return;
  await db
    .delete(MediaTable)
    .where(
      and(
        inArray(MediaTable.key, keys),
        provider ? mediaProviderCondition(provider) : undefined,
      ),
    );
}

/**
 * Rewrite the `key`/`url` columns of every media record whose key starts with
 * `oldPrefix` (e.g. a renamed folder), preserving the relative suffix.
 */
export async function updateMediaKeyPrefix(
  db: DB,
  oldPrefix: string,
  newPrefix: string,
  provider = "r2",
) {
  const suffix = sql`substr(${MediaTable.key}, ${oldPrefix.length + 1})`;
  await db
    .update(MediaTable)
    .set({
      key: sql`${newPrefix} || ${suffix}`,
      url: sql`'/images/' || ${newPrefix} || ${suffix}`,
    })
    .where(
      and(
        mediaProviderCondition(provider),
        sql`substr(${MediaTable.key}, 1, ${oldPrefix.length}) = ${oldPrefix}`,
      ),
    );
}

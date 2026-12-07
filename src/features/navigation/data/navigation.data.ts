import {
  and,
  asc,
  desc,
  eq,
  exists,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import {
  BookmarkFoldersTable,
  BookmarksTable,
  SearchEnginesTable,
} from "@/lib/db/schema";
import type { ImportBookmarksInput } from "../navigation.schema";

/**
 * ownerId 作用域过滤条件。
 * - includeLegacy=true 时额外匹配 owner_id 为 NULL 的「遗留/未归属」数据
 *   （这些旧数据视为超管账号的默认数据）。
 */
function ownerScope(
  column: SQLiteColumn,
  ownerId: string | null,
  includeLegacy: boolean,
) {
  if (ownerId === null) return isNull(column);
  return includeLegacy
    ? or(eq(column, ownerId), isNull(column))
    : eq(column, ownerId);
}

// ==================== Search Engines ====================

export async function getAllSearchEngines(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db
    .select()
    .from(SearchEnginesTable)
    .where(ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy))
    .orderBy(asc(SearchEnginesTable.sortOrder), asc(SearchEnginesTable.id));
}

export async function getEnabledSearchEngines(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db
    .select()
    .from(SearchEnginesTable)
    .where(
      and(
        eq(SearchEnginesTable.enabled, true),
        ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
      ),
    )
    .orderBy(asc(SearchEnginesTable.sortOrder), asc(SearchEnginesTable.id));
}

export async function findSearchEngineById(
  db: DB,
  id: number,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db.query.SearchEnginesTable.findFirst({
    where: and(
      eq(SearchEnginesTable.id, id),
      ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
    ),
  });
}

export async function insertSearchEngine(
  db: DB,
  data: typeof SearchEnginesTable.$inferInsert,
) {
  const [engine] = await db.insert(SearchEnginesTable).values(data).returning();
  return engine;
}

/** 批量插入搜索引擎（用于首次登录时为普通管理员复制超管的引擎集合） */
export async function insertSearchEnginesBatch(
  db: DB,
  data: Array<typeof SearchEnginesTable.$inferInsert>,
) {
  if (data.length === 0) return [];
  return await db.insert(SearchEnginesTable).values(data).returning();
}

export async function updateSearchEngine(
  db: DB,
  id: number,
  data: Partial<
    Omit<
      typeof SearchEnginesTable.$inferInsert,
      "id" | "createdAt" | "updatedAt" | "ownerId"
    >
  >,
  ownerId: string | null,
  includeLegacy = false,
) {
  const [engine] = await db
    .update(SearchEnginesTable)
    .set({
      name: data.name,
      urlTemplate: data.urlTemplate,
      iconUrl: data.iconUrl,
      domain: data.domain,
      sortOrder: data.sortOrder,
      isDefault: data.isDefault,
      enabled: data.enabled,
    })
    .where(
      and(
        eq(SearchEnginesTable.id, id),
        ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
      ),
    )
    .returning();
  return engine;
}

/** Clear this default and select its replacement within one owner-scoped transaction. */
export async function unsetDefaultSearchEngine(
  db: DB,
  id: number,
  data: Parameters<typeof updateSearchEngine>[2],
  ownerId: string | null,
  includeLegacy = false,
) {
  const other = alias(SearchEnginesTable, "replacement_engine");
  const current = alias(SearchEnginesTable, "current_engine");
  const defaults = alias(SearchEnginesTable, "default_engine");
  const replacement = db
    .select({ id: other.id })
    .from(other)
    .where(
      and(ne(other.id, id), ownerScope(other.ownerId, ownerId, includeLegacy)),
    )
    .orderBy(desc(other.enabled), asc(other.sortOrder), asc(other.id))
    .limit(1);
  const sourceExists = db
    .select({ id: current.id })
    .from(current)
    .where(
      and(
        eq(current.id, id),
        ownerScope(current.ownerId, ownerId, includeLegacy),
        eq(current.isDefault, false),
      ),
    );
  const hasDefault = db
    .select({ id: defaults.id })
    .from(defaults)
    .where(
      and(
        ownerScope(defaults.ownerId, ownerId, includeLegacy),
        eq(defaults.isDefault, true),
      ),
    );
  const [updated] = await db.batch([
    db
      .update(SearchEnginesTable)
      .set({
        name: data.name,
        urlTemplate: data.urlTemplate,
        iconUrl: data.iconUrl,
        domain: data.domain,
        sortOrder: data.sortOrder,
        enabled: data.enabled,
        isDefault: false,
      })
      .where(
        and(
          eq(SearchEnginesTable.id, id),
          ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
          exists(replacement),
        ),
      )
      .returning(),
    db
      .update(SearchEnginesTable)
      .set({ isDefault: true })
      .where(
        and(
          eq(SearchEnginesTable.id, sql`(${replacement})`),
          ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
          exists(sourceExists),
          notExists(hasDefault),
        ),
      ),
  ]);
  return updated[0];
}

export async function deleteSearchEngine(
  db: DB,
  id: number,
  ownerId: string | null,
  includeLegacy = false,
) {
  await db
    .delete(SearchEnginesTable)
    .where(
      and(
        eq(SearchEnginesTable.id, id),
        ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
      ),
    );
}

/** 取消当前默认引擎标记（限定在相同 owner 范围内，避免跨账号冲突） */
export async function clearDefaultSearchEngine(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  await db
    .update(SearchEnginesTable)
    .set({ isDefault: false })
    .where(
      and(
        eq(SearchEnginesTable.isDefault, true),
        ownerScope(SearchEnginesTable.ownerId, ownerId, includeLegacy),
      ),
    );
}

// ==================== Bookmark Folders ====================

export async function getAllFolders(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db
    .select()
    .from(BookmarkFoldersTable)
    .where(ownerScope(BookmarkFoldersTable.ownerId, ownerId, includeLegacy))
    .orderBy(asc(BookmarkFoldersTable.sortOrder), asc(BookmarkFoldersTable.id));
}

export async function getFoldersWithCount(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  const ownerCond = ownerScope(
    BookmarkFoldersTable.ownerId,
    ownerId,
    includeLegacy,
  );
  const bookmarkOwnerCond = ownerScope(
    BookmarksTable.ownerId,
    ownerId,
    includeLegacy,
  );
  return await db
    .select({
      id: BookmarkFoldersTable.id,
      name: BookmarkFoldersTable.name,
      sortOrder: BookmarkFoldersTable.sortOrder,
      createdAt: BookmarkFoldersTable.createdAt,
      updatedAt: BookmarkFoldersTable.updatedAt,
      bookmarkCount: sql<number>`count(${BookmarksTable.id})`,
    })
    .from(BookmarkFoldersTable)
    .leftJoin(
      BookmarksTable,
      and(
        eq(BookmarksTable.folderId, BookmarkFoldersTable.id),
        bookmarkOwnerCond,
      ),
    )
    .where(ownerCond)
    .groupBy(BookmarkFoldersTable.id)
    .orderBy(asc(BookmarkFoldersTable.sortOrder), asc(BookmarkFoldersTable.id));
}

export async function findFolderById(
  db: DB,
  id: number,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db.query.BookmarkFoldersTable.findFirst({
    where: and(
      eq(BookmarkFoldersTable.id, id),
      ownerScope(BookmarkFoldersTable.ownerId, ownerId, includeLegacy),
    ),
  });
}

export async function insertFolder(
  db: DB,
  data: typeof BookmarkFoldersTable.$inferInsert,
) {
  const [folder] = await db
    .insert(BookmarkFoldersTable)
    .values(data)
    .returning();
  return folder;
}

export async function updateFolder(
  db: DB,
  id: number,
  data: Partial<
    Omit<
      typeof BookmarkFoldersTable.$inferInsert,
      "id" | "createdAt" | "updatedAt" | "ownerId"
    >
  >,
  ownerId: string | null,
  includeLegacy = false,
) {
  const [folder] = await db
    .update(BookmarkFoldersTable)
    .set({ name: data.name, sortOrder: data.sortOrder })
    .where(
      and(
        eq(BookmarkFoldersTable.id, id),
        ownerScope(BookmarkFoldersTable.ownerId, ownerId, includeLegacy),
      ),
    )
    .returning();
  return folder;
}

export async function deleteFolder(
  db: DB,
  id: number,
  ownerId: string | null,
  includeLegacy = false,
) {
  // 级联删除该文件夹下的所有书签
  await db
    .delete(BookmarkFoldersTable)
    .where(
      and(
        eq(BookmarkFoldersTable.id, id),
        ownerScope(BookmarkFoldersTable.ownerId, ownerId, includeLegacy),
      ),
    );
}

// ==================== Bookmarks ====================

export async function getAllBookmarks(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db
    .select()
    .from(BookmarksTable)
    .where(ownerScope(BookmarksTable.ownerId, ownerId, includeLegacy))
    .orderBy(asc(BookmarksTable.sortOrder), asc(BookmarksTable.id));
}

export async function findBookmarkById(
  db: DB,
  id: number,
  ownerId: string | null,
  includeLegacy = false,
) {
  return await db.query.BookmarksTable.findFirst({
    where: and(
      eq(BookmarksTable.id, id),
      ownerScope(BookmarksTable.ownerId, ownerId, includeLegacy),
    ),
  });
}

export async function insertBookmark(
  db: DB,
  data: typeof BookmarksTable.$inferInsert,
) {
  const [bookmark] = await db.insert(BookmarksTable).values(data).returning();
  return bookmark;
}

export async function insertBookmarksBatch(
  db: DB,
  data: Array<typeof BookmarksTable.$inferInsert>,
) {
  if (data.length === 0) return [];
  return await db.insert(BookmarksTable).values(data).returning();
}

export async function updateBookmark(
  db: DB,
  id: number,
  data: Partial<
    Omit<
      typeof BookmarksTable.$inferInsert,
      "id" | "createdAt" | "updatedAt" | "ownerId"
    >
  >,
  ownerId: string | null,
  includeLegacy = false,
) {
  const [bookmark] = await db
    .update(BookmarksTable)
    .set({
      folderId: data.folderId,
      name: data.name,
      url: data.url,
      sortOrder: data.sortOrder,
    })
    .where(
      and(
        eq(BookmarksTable.id, id),
        ownerScope(BookmarksTable.ownerId, ownerId, includeLegacy),
      ),
    )
    .returning();
  return bookmark;
}

export async function deleteBookmark(
  db: DB,
  id: number,
  ownerId: string | null,
  includeLegacy = false,
) {
  await db
    .delete(BookmarksTable)
    .where(
      and(
        eq(BookmarksTable.id, id),
        ownerScope(BookmarksTable.ownerId, ownerId, includeLegacy),
      ),
    );
}

export async function deleteAllBookmarks(
  db: DB,
  ownerId: string | null,
  includeLegacy = false,
) {
  await db
    .delete(BookmarksTable)
    .where(ownerScope(BookmarksTable.ownerId, ownerId, includeLegacy));
}

const MAX_IMPORT_JSON_BYTES = 64 * 1024;

/** All destructive and dependent writes commit in one D1 batch transaction. */
export async function importBookmarksAtomic(
  db: DB,
  data: ImportBookmarksInput,
  ownerId: string,
  includeLegacy = false,
) {
  const statements: BatchItem<"sqlite">[] = [];
  const bookmarkStatementIndexes: number[] = [];
  const folderScope = ownerScope(
    BookmarkFoldersTable.ownerId,
    ownerId,
    includeLegacy,
  );
  if (data.replace) {
    statements.push(
      db
        .delete(BookmarksTable)
        .where(ownerScope(BookmarksTable.ownerId, ownerId, includeLegacy)),
      db.delete(BookmarkFoldersTable).where(folderScope),
    );
  }

  const encoder = new TextEncoder();
  const ensuredFolders = new Set<string>();
  for (const item of data.items) {
    if (item.bookmarks.length === 0) continue;
    const folderName = item.folderName || null;
    const folderMatch = and(
      folderScope,
      eq(BookmarkFoldersTable.name, folderName ?? ""),
    );
    if (folderName && !ensuredFolders.has(folderName)) {
      // Raw SELECT follows the table column order, including generated id/time.
      // The lookup executes inside this batch, never before its transaction.
      statements.push(
        db.insert(BookmarkFoldersTable).select(sql`
        SELECT NULL, ${folderName}, 0, ${ownerId}, unixepoch(), unixepoch()
        WHERE NOT EXISTS (
          SELECT 1 FROM ${BookmarkFoldersTable} WHERE ${folderMatch}
        )
      `),
      );
      ensuredFolders.add(folderName);
    }
    const folderId = folderName
      ? sql`(SELECT ${BookmarkFoldersTable.id} FROM ${BookmarkFoldersTable}
          WHERE ${folderMatch}
          ORDER BY ${BookmarkFoldersTable.sortOrder}, ${BookmarkFoldersTable.id} LIMIT 1)`
      : sql`NULL`;
    const addChunk = (entries: string[]) => {
      bookmarkStatementIndexes.push(statements.length);
      // One JSON parameter replaces row-count-dependent binds; the byte cap
      // also prevents an unbounded URL from exceeding D1's bound-value budget.
      statements.push(
        db
          .insert(BookmarksTable)
          .select(sql`
        SELECT NULL, ${folderId}, json_extract(value, '$.name'),
          json_extract(value, '$.url'), json_extract(value, '$.sortOrder'),
          ${ownerId}, unixepoch(), unixepoch()
        FROM json_each(${`[${entries.join(",")}]`})
      `)
          .returning({ id: BookmarksTable.id }),
      );
    };
    let entries: string[] = [];
    let bytes = 2;
    for (const [index, bookmark] of item.bookmarks.entries()) {
      const entry = JSON.stringify({
        name: bookmark.name,
        url: bookmark.url,
        sortOrder: index + 1,
      });
      const entryBytes = encoder.encode(entry).byteLength;
      if (entryBytes + 2 > MAX_IMPORT_JSON_BYTES) {
        throw new Error("Bookmark import entry exceeds the byte limit");
      }
      if (entries.length && bytes + 1 + entryBytes > MAX_IMPORT_JSON_BYTES) {
        addChunk(entries);
        entries = [];
        bytes = 2;
      }
      bytes += entryBytes + (entries.length ? 1 : 0);
      entries.push(entry);
    }
    if (entries.length) addChunk(entries);
  }
  const [first, ...rest] = statements;
  if (!first) return 0;
  const results = await db.batch([first, ...rest]);
  return bookmarkStatementIndexes.reduce(
    (count, index) => count + (results[index] as { id: number }[]).length,
    0,
  );
}

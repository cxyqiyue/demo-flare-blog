import { and, eq, sql } from "drizzle-orm";
import { buildMediaReferenceWrite } from "@/features/media/data/media-references.data";
import { AboutArticleTable } from "@/lib/db/schema";

export async function findAboutArticle(db: DB) {
  const rows = await db.select().from(AboutArticleTable).limit(1);
  return rows[0] ?? null;
}

export async function findAboutArticleById(db: DB, id: number) {
  const rows = await db
    .select()
    .from(AboutArticleTable)
    .where(eq(AboutArticleTable.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function insertAboutArticle(
  db: DB,
  data: { title: string; markdown: string },
) {
  const [article] = await db.insert(AboutArticleTable).values(data).returning();
  return article;
}

/** Save the singleton in one statement while preserving its id and creation time. */
export async function upsertAboutArticle(
  db: DB,
  data: { title: string; markdown: string },
) {
  const media = await buildMediaReferenceWrite(db, {
    sourceType: "about",
    sourceId: "global",
    documents: [data.title, data.markdown],
    guard: sql`1`,
  });
  const guard = and(...media.guards)!;
  const write = db
    .insert(AboutArticleTable)
    .select(sql`
      SELECT NULL, ${data.title}, ${data.markdown}, NULL, NULL, unixepoch(), unixepoch()
      WHERE ${guard}
    `)
    .onConflictDoUpdate({
      target: sql`1 = 1`,
      set: { ...data, renderedHtml: null, renderVersion: null },
      setWhere: guard,
    })
    .returning();
  const [first, ...rest] = media.statements;
  if (!first) throw new Error("MEDIA_REFERENCE_WRITE_REQUIRED");
  const results = await db.batch([first, ...rest, write]);
  const articles = results[
    results.length - 1
  ] as unknown as (typeof AboutArticleTable.$inferSelect)[];
  if (!articles[0]) throw new Error("MEDIA_DELETE_RESERVED");
  return articles[0];
}

export async function updateAboutArticle(
  db: DB,
  id: number,
  data: { title: string; markdown: string },
) {
  const [article] = await db
    .update(AboutArticleTable)
    .set({ ...data, renderedHtml: null, renderVersion: null })
    .where(eq(AboutArticleTable.id, id))
    .returning();
  return article;
}

/**
 * 更新预渲染缓存（renderedHtml + renderVersion）。
 * 在 markdown 内容不变但渲染管线变更时，仅更新渲染结果而不修改原文。
 */
export async function updateRenderedCache(
  db: DB,
  id: number,
  data: { renderedHtml: string; renderVersion: string },
  sourceMarkdown: string,
) {
  await db
    .update(AboutArticleTable)
    .set(data)
    .where(
      and(
        eq(AboutArticleTable.id, id),
        eq(AboutArticleTable.markdown, sourceMarkdown),
      ),
    );
}

/**
 * 清除预渲染缓存（保存新内容后调用，下次读取时重新渲染）。
 */
export async function clearRenderedCache(db: DB, id: number) {
  await db
    .update(AboutArticleTable)
    .set({ renderedHtml: null, renderVersion: null })
    .where(eq(AboutArticleTable.id, id));
}

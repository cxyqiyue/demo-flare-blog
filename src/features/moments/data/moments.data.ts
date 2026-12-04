import { and, count, desc, eq, exists, gt, inArray, or, sql, type SQL } from "drizzle-orm";
import { buildMediaReferenceWrite, buildMediaReferenceDelete } from "@/features/media/data/media-references.data";
import type { BatchItem } from "drizzle-orm/batch";
import {
  CommentsTable,
  MomentLikesTable,
  MomentsTable,
  user,
} from "@/lib/db/schema";

export async function insertMoment(db: DB, data: typeof MomentsTable.$inferInsert, options: { ownOrigins?: readonly string[] } = {}) {
  const id = data.id ?? sql<number>`(SELECT COALESCE(MAX(id), 0) + 1 FROM moments)`;
  const token = crypto.randomUUID();
  const prepared = await buildMediaReferenceWrite(db, { sourceType: "moment", sourceId: typeof id === "number" ? String(id) : id, documents: [data.content, data.images, data.videoUrl], guard: sql`1`, ownOrigins: options.ownOrigins });
  const target = and(...prepared.guards) ?? sql`1`;
  const checked = await buildMediaReferenceWrite(db, { sourceType: "moment", sourceId: typeof id === "number" ? String(id) : id, documents: [data.content, data.images, data.videoUrl], guard: target, ownOrigins: options.ownOrigins });
  const insert = db.insert(MomentsTable).select(sql`SELECT ${id}, ${token}, ${JSON.stringify(data.content ?? null)}, ${JSON.stringify(data.images ?? [])}, ${data.videoUrl ?? null}, ${data.authorUserId ?? null}, unixepoch(), unixepoch() WHERE ${target}`).returning();
  const results = await db.batch([...checked.statements, insert] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return (results.at(-1) as typeof MomentsTable.$inferSelect[])[0];
}

export async function findMomentById(db: DB, id: number) {
  return await db.query.MomentsTable.findFirst({
    where: eq(MomentsTable.id, id),
  });
}

export async function findMomentPage(db: DB, id: number, limit: number) {
  const moment = await findMomentById(db, id);
  if (!moment) return null;
  const [row] = await db
    .select({ total: count() })
    .from(MomentsTable)
    .where(
      or(
        gt(MomentsTable.createdAt, moment.createdAt),
        and(
          eq(MomentsTable.createdAt, moment.createdAt),
          gt(MomentsTable.id, id),
        ),
      ),
    );
  return Math.floor(row.total / limit) + 1;
}

export async function getAllMoments(
  db: DB,
  options: { offset?: number; limit?: number | null } = {},
) {
  const { offset = 0, limit = 50 } = options;
  return await db
    .select({
      id: MomentsTable.id,
      saveToken: MomentsTable.saveToken,
      content: MomentsTable.content,
      images: MomentsTable.images,
      videoUrl: MomentsTable.videoUrl,
      authorUserId: MomentsTable.authorUserId,
      createdAt: MomentsTable.createdAt,
      updatedAt: MomentsTable.updatedAt,
      author: {
        id: user.id,
        name: user.name,
        image: user.image,
      },
    })
    .from(MomentsTable)
    .leftJoin(user, eq(MomentsTable.authorUserId, user.id))
    .orderBy(desc(MomentsTable.createdAt), desc(MomentsTable.id))
    .limit(limit == null ? 1000 : Math.min(limit, 100))
    .offset(offset);
}

export interface MomentWriteExpected { authorUserId: string | null; saveToken: string }
function momentTarget(id: number, expected: MomentWriteExpected, guards: SQL[] = []) {
  return and(eq(MomentsTable.id, id), sql`${MomentsTable.authorUserId} IS ${expected.authorUserId}`, eq(MomentsTable.saveToken, expected.saveToken), ...guards)!;
}
export async function updateMoment(db: DB, id: number, data: { content: typeof MomentsTable.$inferInsert.content; images: string[]; videoUrl?: string | null }, expected?: MomentWriteExpected, options: { ownOrigins?: readonly string[]; guards?: SQL[]; before?: BatchItem<"sqlite">[] } = {}) {
  const current = await findMomentById(db, id);
  if (!current) return null;
  const state = expected ?? { authorUserId: current.authorUserId, saveToken: current.saveToken };
  const base = momentTarget(id, state, options.guards);
  const documents = [data.content, data.images, data.videoUrl === undefined ? current.videoUrl : data.videoUrl];
  const prepared = await buildMediaReferenceWrite(db, { sourceType: "moment", sourceId: String(id), documents, guard: exists(db.select({ id: MomentsTable.id }).from(MomentsTable).where(base)), ownOrigins: options.ownOrigins });
  const target = momentTarget(id, state, [...(options.guards ?? []), ...prepared.guards]);
  const checked = await buildMediaReferenceWrite(db, { sourceType: "moment", sourceId: String(id), documents, guard: exists(db.select({ id: MomentsTable.id }).from(MomentsTable).where(target)), ownOrigins: options.ownOrigins });
  const update = db.update(MomentsTable).set({ ...data, saveToken: crypto.randomUUID() }).where(target).returning();
  const results = await db.batch([...(options.before ?? []), ...checked.statements, update] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return (results.at(-1) as typeof MomentsTable.$inferSelect[])[0] ?? null;
}
export async function deleteMoment(db: DB, id: number, expected?: MomentWriteExpected) {
  const current = await findMomentById(db, id);
  if (!current) return false;
  const target = momentTarget(id, expected ?? { authorUserId: current.authorUserId, saveToken: current.saveToken });
  const remove = db.delete(MomentsTable).where(target).returning({ id: MomentsTable.id });
  const results = await db.batch([...buildMediaReferenceDelete(db, { sourceType: "moment", sourceId: String(id), guard: exists(db.select({ id: MomentsTable.id }).from(MomentsTable).where(target)) }), remove] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return (results.at(-1) as Array<{ id: number }>).length === 1;
}

export async function countAllMoments(db: DB): Promise<number> {
  const [row] = await db.select({ total: count() }).from(MomentsTable);
  return row?.total ?? 0;
}

export async function findMomentLike(db: DB, momentId: number, userId: string) {
  return await db.query.MomentLikesTable.findFirst({
    where: and(
      eq(MomentLikesTable.momentId, momentId),
      eq(MomentLikesTable.userId, userId),
    ),
  });
}

export async function insertMomentLike(
  db: DB,
  momentId: number,
  userId: string,
) {
  await db
    .insert(MomentLikesTable)
    .values({ momentId, userId })
    .onConflictDoNothing();
}

export async function deleteMomentLike(
  db: DB,
  momentId: number,
  userId: string,
) {
  await db
    .delete(MomentLikesTable)
    .where(
      and(
        eq(MomentLikesTable.momentId, momentId),
        eq(MomentLikesTable.userId, userId),
      ),
    );
}

export async function countMomentLikesForIds(
  db: DB,
  momentIds: number[],
): Promise<Record<number, number>> {
  if (momentIds.length === 0) return {};
  const rows = await db
    .select({
      momentId: MomentLikesTable.momentId,
      count: count(),
    })
    .from(MomentLikesTable)
    .where(inArray(MomentLikesTable.momentId, momentIds))
    .groupBy(MomentLikesTable.momentId);
  return Object.fromEntries(rows.map((r) => [r.momentId, r.count]));
}

export async function getLikedMomentIdsByUser(
  db: DB,
  userId: string,
  momentIds: number[],
): Promise<number[]> {
  if (momentIds.length === 0) return [];
  const rows = await db
    .select({ momentId: MomentLikesTable.momentId })
    .from(MomentLikesTable)
    .where(
      and(
        inArray(MomentLikesTable.momentId, momentIds),
        eq(MomentLikesTable.userId, userId),
      ),
    );
  return rows.map((r) => r.momentId);
}

export async function countMomentCommentsForIds(
  db: DB,
  momentIds: number[],
): Promise<Record<number, number>> {
  if (momentIds.length === 0) return {};
  const rows = await db
    .select({
      momentId: CommentsTable.momentId,
      count: count(),
    })
    .from(CommentsTable)
    .where(
      and(
        inArray(CommentsTable.momentId, momentIds),
        eq(CommentsTable.status, "published"),
      ),
    )
    .groupBy(CommentsTable.momentId);
  return Object.fromEntries(rows.map((r) => [r.momentId, r.count]));
}

export async function getAuthorMap(
  db: DB,
  userIds: Array<string | null>,
): Promise<Record<string, { id: string; name: string; image: string | null }>> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return {};
  const rows = await db
    .select({ id: user.id, name: user.name, image: user.image })
    .from(user)
    .where(inArray(user.id, ids));
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

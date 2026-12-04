import { and, eq, exists, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { buildMediaReferenceWrite } from "@/features/media/data/media-references.data";
import {
  type PostRevisionReason,
  type PostRevisionSnapshot,
  PostRevisionsTable,
  PostsTable,
} from "@/lib/db/schema";

export interface PostWriteExpected {
  authorId: string | null;
  generation: number;
  saveToken?: string;
}
export interface GuardedWriteOptions {
  guards?: SQL[];
  before?: BatchItem<"sqlite">[];
  revision?: RevisionWrite;
  ownOrigins?: readonly string[];
  publish?: boolean;
}
export interface RevisionWrite {
  postId: number;
  reason: PostRevisionReason;
  snapshotJson: PostRevisionSnapshot;
  snapshotHash: string;
  restoredFromRevisionId?: number | null;
}
export function postWriteTarget(
  id: number,
  expected: PostWriteExpected,
  guards: SQL[] = [],
) {
  return and(
    eq(PostsTable.id, id),
    sql`${PostsTable.authorId} IS ${expected.authorId}`,
    eq(PostsTable.publicationGeneration, expected.generation),
    expected.saveToken === undefined
      ? undefined
      : eq(PostsTable.saveToken, expected.saveToken),
    ...guards,
  )!;
}
export function buildRevisionInsert(db: DB, data: RevisionWrite, target: SQL) {
  return db
    .insert(PostRevisionsTable)
    .select(
      db
        .select({
          id: sql<number | null>`NULL`.as("id"),
          postId: sql<number>`${data.postId}`.as("post_id"),
          reason: sql<PostRevisionReason>`${data.reason}`.as("reason"),
          snapshotJson:
            sql<PostRevisionSnapshot>`${JSON.stringify(data.snapshotJson)}`.as(
              "snapshot_json",
            ),
          snapshotHash: sql<string>`${data.snapshotHash}`.as("snapshot_hash"),
          restoredFromRevisionId: sql<
            number | null
          >`${data.restoredFromRevisionId ?? null}`.as(
            "restored_from_revision_id",
          ),
          // Match the clock used by automatic-revision interval checks.
          createdAt: sql<Date>`${Math.floor(Date.now() / 1000)}`.as(
            "created_at",
          ),
        })
        .from(PostsTable)
        .where(target),
    )
    .returning();
}
export async function prepareRevisionReferences(
  db: DB,
  data: RevisionWrite,
  guard: SQL,
  ownOrigins?: readonly string[],
) {
  return await buildMediaReferenceWrite(db, {
    sourceType: "revision",
    sourceId: `${data.postId}:${data.snapshotHash}:${data.reason}`,
    documents: [data.snapshotJson],
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(guard),
    ),
    ownOrigins,
  });
}

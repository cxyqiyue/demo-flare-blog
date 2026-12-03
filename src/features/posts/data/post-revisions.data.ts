import { and, desc, eq, exists, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import {
  CategoriesTable,
  PostCategoriesTable,
  type PostRevisionReason,
  type PostRevisionSnapshot,
  PostRevisionsTable,
  PostsTable,
  PostTagsTable,
} from "@/lib/db/schema";
import { findPostById } from "./posts.data";

function normalizeTagIds(tagIds: Array<number>) {
  return [...new Set(tagIds)].sort((a, b) => a - b);
}

export async function listPostRevisions(db: DB, postId: number) {
  return await db.query.PostRevisionsTable.findMany({
    where: eq(PostRevisionsTable.postId, postId),
    orderBy: [desc(PostRevisionsTable.createdAt), desc(PostRevisionsTable.id)],
  });
}

export async function findPostRevisionById(
  db: DB,
  postId: number,
  revisionId: number,
) {
  return await db.query.PostRevisionsTable.findFirst({
    where: and(
      eq(PostRevisionsTable.postId, postId),
      eq(PostRevisionsTable.id, revisionId),
    ),
  });
}

export async function insertPostRevision(
  db: DB,
  data: {
    postId: number;
    reason: PostRevisionReason;
    snapshotJson: PostRevisionSnapshot;
    snapshotHash: string;
    restoredFromRevisionId?: number | null;
  },
) {
  const [revision] = await db
    .insert(PostRevisionsTable)
    .values({
      postId: data.postId,
      reason: data.reason,
      snapshotJson: data.snapshotJson,
      snapshotHash: data.snapshotHash,
      restoredFromRevisionId: data.restoredFromRevisionId ?? null,
    })
    .returning();

  return revision;
}

export async function findLatestPostRevision(
  db: DB,
  postId: number,
  options: {
    reason?: PostRevisionReason;
  } = {},
) {
  return await db.query.PostRevisionsTable.findFirst({
    where: and(
      eq(PostRevisionsTable.postId, postId),
      options.reason
        ? eq(PostRevisionsTable.reason, options.reason)
        : undefined,
    ),
    orderBy: [desc(PostRevisionsTable.createdAt), desc(PostRevisionsTable.id)],
  });
}

export async function trimAutoRevisions(
  db: DB,
  postId: number,
  options: {
    keep: number;
  },
) {
  const revisions = await db.query.PostRevisionsTable.findMany({
    where: and(
      eq(PostRevisionsTable.postId, postId),
      eq(PostRevisionsTable.reason, "auto"),
    ),
    columns: {
      id: true,
    },
    orderBy: [desc(PostRevisionsTable.createdAt), desc(PostRevisionsTable.id)],
  });

  const staleRevisionIds = revisions
    .slice(options.keep)
    .map((revision) => revision.id);
  if (staleRevisionIds.length === 0) {
    return;
  }

  await db
    .delete(PostRevisionsTable)
    .where(inArray(PostRevisionsTable.id, staleRevisionIds));
}

export async function restorePostSnapshot(
  db: DB,
  data: {
    postId: number;
    snapshot: PostRevisionSnapshot;
    expected: { authorId: string | null; generation: number };
    backupRevision: {
      reason: PostRevisionReason;
      snapshotJson: PostRevisionSnapshot;
      snapshotHash: string;
      restoredFromRevisionId?: number | null;
    };
  },
) {
  const postTarget = and(
    eq(PostsTable.id, data.postId),
    sql`${PostsTable.authorId} IS ${data.expected.authorId}`,
    eq(PostsTable.publicationGeneration, data.expected.generation),
  );
  const postMatches = exists(
    db.select({ id: PostsTable.id }).from(PostsTable).where(postTarget),
  );
  const tagIds = normalizeTagIds(data.snapshot.tagIds);
  const backupInsert = db.insert(PostRevisionsTable).select(
    db
      .select({
        id: sql<number | null>`NULL`.as("id"),
        postId: sql<number>`${data.postId}`.as("post_id"),
        reason: sql<PostRevisionReason>`${data.backupRevision.reason}`.as(
          "reason",
        ),
        snapshotJson:
          sql<PostRevisionSnapshot>`${JSON.stringify(data.backupRevision.snapshotJson)}`.as(
            "snapshot_json",
          ),
        snapshotHash: sql<string>`${data.backupRevision.snapshotHash}`.as(
          "snapshot_hash",
        ),
        restoredFromRevisionId: sql<
          number | null
        >`${data.backupRevision.restoredFromRevisionId ?? null}`.as(
          "restored_from_revision_id",
        ),
        createdAt: sql<Date>`unixepoch()`.as("created_at"),
      })
      .from(PostsTable)
      .where(postTarget),
  );
  const batchQueries: [BatchItem<"sqlite">, ...Array<BatchItem<"sqlite">>] = [
    backupInsert,
    db
      .update(PostsTable)
      .set({
        title: data.snapshot.title,
        summary: data.snapshot.summary,
        slug: data.snapshot.slug,
        status: data.snapshot.status,
        publishedAt: data.snapshot.publishedAt
          ? new Date(data.snapshot.publishedAt)
          : null,
        readTimeInMinutes: data.snapshot.readTimeInMinutes,
        contentJson: data.snapshot.contentJson,
      })
      .where(postTarget)
      .returning({ id: PostsTable.id }),
    db
      .delete(PostTagsTable)
      .where(and(eq(PostTagsTable.postId, data.postId), postMatches)),
  ];

  if (tagIds.length > 0) {
    batchQueries.push(
      db.insert(PostTagsTable).select(sql`
        SELECT ${data.postId}, CAST(value AS INTEGER)
        FROM json_each(${JSON.stringify(tagIds)})
        WHERE ${postMatches}
      `),
    );
  }

  const requestedCategoryId = data.snapshot.categoryId ?? null;
  const category =
    requestedCategoryId === null
      ? null
      : await db
          .select({ id: CategoriesTable.id })
          .from(CategoriesTable)
          .where(eq(CategoriesTable.id, requestedCategoryId))
          .get();
  batchQueries.push(
    db
      .insert(PostCategoriesTable)
      .select(
        db
          .select({
            postId: sql<number>`${data.postId}`.as("post_id"),
            categoryId: sql<number | null>`${category?.id ?? null}`.as(
              "category_id",
            ),
            publicCategoryId: sql<number | null>`NULL`.as("public_category_id"),
          })
          .from(PostsTable)
          .where(postTarget),
      )
      .onConflictDoUpdate({
        target: PostCategoriesTable.postId,
        set: { categoryId: category?.id ?? null },
      }),
  );
  const results = await db.batch(batchQueries);
  const updateResult = results[1] as Array<{ id: number }>;
  if (updateResult.length === 0) return null;
  return await findPostById(db, data.postId);
}

export async function deletePostRevisions(
  db: DB,
  postId: number,
  revisionIds: Array<number>,
) {
  if (revisionIds.length === 0) {
    return [];
  }

  return await db
    .delete(PostRevisionsTable)
    .where(
      and(
        eq(PostRevisionsTable.postId, postId),
        inArray(PostRevisionsTable.id, revisionIds),
      ),
    )
    .returning({
      id: PostRevisionsTable.id,
    });
}

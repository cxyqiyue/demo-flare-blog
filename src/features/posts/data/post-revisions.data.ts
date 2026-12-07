import { and, desc, eq, exists, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { buildMediaReferenceWrite } from "@/features/media/data/media-references.data";
import {
  CategoriesTable,
  PostCategoriesTable,
  PostRevisionsTable,
  PostsTable,
  PostTagsTable,
  TagsTable,
} from "@/lib/db/schema";
import { findPostById } from "./posts.data";
import {
  buildRevisionInsert,
  type GuardedWriteOptions,
  type PostWriteExpected,
  postWriteTarget,
  prepareRevisionReferences,
  type RevisionWrite,
} from "./save-state";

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
  data: RevisionWrite,
  expected?: PostWriteExpected,
) {
  const post = await findPostById(db, data.postId);
  if (!post) return null;
  const state = {
    authorId: post.authorId,
    generation: post.publicationGeneration,
    ...expected,
    saveToken: expected?.saveToken ?? post.saveToken,
  };
  const base = postWriteTarget(data.postId, state);
  const media = await prepareRevisionReferences(db, data, base);
  const target = postWriteTarget(data.postId, state, media.guards);
  const checked = await prepareRevisionReferences(db, data, target);
  const queries: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
    ...checked.statements,
    buildRevisionInsert(db, data, target),
  ] as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
  // Trim in the same transaction; stale attempts cannot delete any history.
  if (data.reason === "auto")
    queries.push(
      db.delete(PostRevisionsTable).where(
        and(
          eq(PostRevisionsTable.postId, data.postId),
          eq(PostRevisionsTable.reason, "auto"),
          exists(
            db.select({ id: PostsTable.id }).from(PostsTable).where(target),
          ),
          inArray(
            PostRevisionsTable.id,
            db
              .select({ id: PostRevisionsTable.id })
              .from(PostRevisionsTable)
              .where(
                and(
                  eq(PostRevisionsTable.postId, data.postId),
                  eq(PostRevisionsTable.reason, "auto"),
                ),
              )
              .orderBy(
                desc(PostRevisionsTable.createdAt),
                desc(PostRevisionsTable.id),
              )
              .limit(100000)
              .offset(30),
          ),
        ),
      ),
    );
  const results = await db.batch(queries);
  return (
    (
      results[checked.statements.length] as Array<
        typeof PostRevisionsTable.$inferSelect
      >
    )[0] ?? null
  );
}
export async function findLatestPostRevision(
  db: DB,
  postId: number,
  options: { reason?: RevisionWrite["reason"] } = {},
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
  options: { keep: number },
) {
  await db.delete(PostRevisionsTable).where(
    inArray(
      PostRevisionsTable.id,
      db
        .select({ id: PostRevisionsTable.id })
        .from(PostRevisionsTable)
        .where(
          and(
            eq(PostRevisionsTable.postId, postId),
            eq(PostRevisionsTable.reason, "auto"),
          ),
        )
        .orderBy(
          desc(PostRevisionsTable.createdAt),
          desc(PostRevisionsTable.id),
        )
        .limit(100000)
        .offset(options.keep),
    ),
  );
}
export async function restorePostSnapshot(
  db: DB,
  data: {
    postId: number;
    snapshot: RevisionWrite["snapshotJson"];
    expected: PostWriteExpected;
    backupRevision: Omit<RevisionWrite, "postId">;
  },
  options: GuardedWriteOptions = {},
) {
  const post = await findPostById(db, data.postId);
  if (!post) return null;
  const state = {
    ...data.expected,
    saveToken: data.expected.saveToken ?? post.saveToken,
  };
  const backup = { ...data.backupRevision, postId: data.postId };
  const base = postWriteTarget(data.postId, state, options.guards);
  const documents = [
    data.snapshot.contentJson,
    post.publicContentJson,
    post.publicSnapshotJson,
    data.snapshot.title,
    data.snapshot.summary,
  ];
  const media = await buildMediaReferenceWrite(db, {
    sourceType: "post",
    sourceId: String(data.postId),
    documents,
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(base),
    ),
    ownOrigins: options.ownOrigins,
  });
  const revisionMedia = await prepareRevisionReferences(
    db,
    backup,
    base,
    options.ownOrigins,
  );
  const target = postWriteTarget(data.postId, state, [
    ...(options.guards ?? []),
    ...media.guards,
    ...revisionMedia.guards,
  ]);
  const checkedMedia = await buildMediaReferenceWrite(db, {
    sourceType: "post",
    sourceId: String(data.postId),
    documents,
    guard: exists(
      db.select({ id: PostsTable.id }).from(PostsTable).where(target),
    ),
    ownOrigins: options.ownOrigins,
  });
  const checkedRevision = await prepareRevisionReferences(
    db,
    backup,
    target,
    options.ownOrigins,
  );
  const matches = exists(
    db.select({ id: PostsTable.id }).from(PostsTable).where(target),
  );
  const queries: BatchItem<"sqlite">[] = [
    ...(options.before ?? []),
    ...checkedRevision.statements,
    buildRevisionInsert(db, backup, target),
    db
      .delete(PostTagsTable)
      .where(and(eq(PostTagsTable.postId, data.postId), matches)),
  ];
  const tagIds = [...new Set(data.snapshot.tagIds)];
  if (tagIds.length)
    queries.push(
      db
        .insert(PostTagsTable)
        .select(
          sql`SELECT ${data.postId}, ${TagsTable.id} FROM json_each(${JSON.stringify(tagIds)}) JOIN ${TagsTable} ON ${TagsTable.id} = CAST(value AS INTEGER) WHERE ${matches}`,
        ),
    );
  const requested = data.snapshot.categoryId ?? null;
  const category =
    requested == null
      ? null
      : await db
          .select({ id: CategoriesTable.id })
          .from(CategoriesTable)
          .where(eq(CategoriesTable.id, requested))
          .get();
  queries.push(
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
          .where(target),
      )
      .onConflictDoUpdate({
        target: PostCategoriesTable.postId,
        set: { categoryId: category?.id ?? null },
      }),
  );
  const update = db
    .update(PostsTable)
    .set({
      title: data.snapshot.title,
      summary: data.snapshot.summary,
      slug: data.snapshot.slug,
      status: data.snapshot.status,
      publicationGeneration: sql`${PostsTable.publicationGeneration} + 1`,
      publishedAt: data.snapshot.publishedAt
        ? new Date(data.snapshot.publishedAt)
        : null,
      readTimeInMinutes: data.snapshot.readTimeInMinutes,
      contentJson: data.snapshot.contentJson,
      saveToken: crypto.randomUUID(),
      updatedAt: new Date(),
    })
    .where(target)
    .returning({ id: PostsTable.id });
  queries.push(...checkedMedia.statements, update);
  const results = await db.batch(
    queries as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
  );
  return (results.at(-1) as Awaited<typeof update>).length
    ? await findPostById(db, data.postId)
    : null;
}
export async function deletePostRevisions(
  db: DB,
  postId: number,
  revisionIds: number[],
  expected?: PostWriteExpected,
) {
  if (!expected) {
    if (!revisionIds.length) return [];
    return await db
      .delete(PostRevisionsTable)
      .where(
        and(
          eq(PostRevisionsTable.postId, postId),
          inArray(PostRevisionsTable.id, revisionIds),
        ),
      )
      .returning({ id: PostRevisionsTable.id });
  }
  const target = postWriteTarget(postId, expected);
  const [matched, deleted] = await db.batch([
    db.select({ id: PostsTable.id }).from(PostsTable).where(target),
    db
      .delete(PostRevisionsTable)
      .where(
        and(
          eq(PostRevisionsTable.postId, postId),
          inArray(PostRevisionsTable.id, revisionIds),
          exists(
            db.select({ id: PostsTable.id }).from(PostsTable).where(target),
          ),
        ),
      )
      .returning({ id: PostRevisionsTable.id }),
  ]);
  return matched.length ? deleted : null;
}

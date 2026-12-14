import { and, asc, count, eq, exists, inArray, ne, sql } from "drizzle-orm";
import { buildPostWhereClause } from "@/features/posts/data/helper";
import {
  publicPostCategoryId,
  publicPostCategoryName,
} from "@/features/posts/data/public-snapshot";
import {
  CategoriesTable,
  PostCategoriesTable,
  PostsTable,
} from "@/lib/db/schema";

/** Published categories remain discoverable after a draft/global rename or deletion. */
export async function getPublicCategories(db: DB) {
  const rows = await db
    .select({
      id: publicPostCategoryId,
      name: publicPostCategoryName,
      postCount: count(PostsTable.id),
    })
    .from(PostsTable)
    .where(
      and(
        buildPostWhereClause({
          publicOnly: true,
          allowedVisibilities: ["public"],
        }),
        sql`${publicPostCategoryId} IS NOT NULL`,
      ),
    )
    .groupBy(publicPostCategoryId, publicPostCategoryName)
    .orderBy(asc(publicPostCategoryName));
  return rows.filter(
    (row): row is { id: number; name: string; postCount: number } =>
      row.id !== null && row.name !== null,
  );
}

/** All categories, including unused ones; counts follow editable assignments, not publication snapshots. */
export async function getManageCategories(db: DB) {
  return db
    .select({
      id: CategoriesTable.id,
      name: CategoriesTable.name,
      postCount: count(PostCategoriesTable.postId),
    })
    .from(CategoriesTable)
    .leftJoin(
      PostCategoriesTable,
      eq(CategoriesTable.id, PostCategoriesTable.categoryId),
    )
    .groupBy(CategoriesTable.id)
    .orderBy(asc(CategoriesTable.name), asc(CategoriesTable.id));
}

export async function updateCategory(db: DB, id: number, name: string) {
  return db.batch([
    db
      .update(PostsTable)
      .set({
        saveToken: sql`lower(hex(randomblob(16)))`,
        updatedAt: sql`${PostsTable.updatedAt}`,
      })
      .where(
        and(
          inArray(
            PostsTable.id,
            db
              .select({ id: PostCategoriesTable.postId })
              .from(PostCategoriesTable)
              .where(eq(PostCategoriesTable.categoryId, id)),
          ),
          exists(
            db
              .select({ id: CategoriesTable.id })
              .from(CategoriesTable)
              .where(
                and(eq(CategoriesTable.id, id), ne(CategoriesTable.name, name)),
              ),
          ),
        ),
      ),
    db
      .update(CategoriesTable)
      .set({ name })
      .where(eq(CategoriesTable.id, id))
      .returning(),
  ]);
}

export async function deleteCategory(db: DB, id: number) {
  return db.batch([
    db
      .update(PostsTable)
      .set({
        saveToken: sql`lower(hex(randomblob(16)))`,
        updatedAt: sql`${PostsTable.updatedAt}`,
      })
      .where(
        inArray(
          PostsTable.id,
          db
            .select({ id: PostCategoriesTable.postId })
            .from(PostCategoriesTable)
            .where(eq(PostCategoriesTable.categoryId, id)),
        ),
      ),
    db.delete(CategoriesTable).where(eq(CategoriesTable.id, id)).returning(),
  ]);
}

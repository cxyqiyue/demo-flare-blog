import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as PostRepo from "@/features/posts/data/posts.data";
import {
  CategoriesTable,
  PostCategoriesTable,
  PostsTable,
  user,
} from "@/lib/db/schema";
import { createNodeD1 } from "../../../../tests/node-d1";
import {
  deleteCategory,
  getManageCategories,
  getPublicCategories,
  updateCategory,
} from "./categories.data";

let storage: ReturnType<typeof createNodeD1>;
const expected = (post: typeof PostsTable.$inferSelect) => ({
  authorId: post.authorId,
  generation: post.publicationGeneration,
  saveToken: post.saveToken,
});

async function fixture() {
  const [publishedCategory, editableCategory, unusedCategory] = await storage.db
    .insert(CategoriesTable)
    .values([
      { name: "Published A" },
      { name: "Editable B" },
      { name: "Unused" },
    ])
    .returning();
  const draft = await PostRepo.insertPost(storage.db, {
    title: "Published post",
    slug: "category-snapshot",
    authorId: "owner",
    contentJson: { type: "doc", content: [] },
    publishedAt: new Date("2020-01-01"),
  });
  const published = await PostRepo.updatePost(
    storage.db,
    draft.id,
    { status: "published" },
    expected(draft),
    { categoryId: publishedCategory.id },
  );
  if (!published) throw new Error("Fixture publication failed");
  return { published, publishedCategory, editableCategory, unusedCategory };
}

beforeEach(async () => {
  storage = createNodeD1();
  await storage.db
    .insert(user)
    .values({ id: "owner", name: "Owner", email: "owner@example.com" });
});
afterEach(() => storage.close());

describe("category management and publication projections", () => {
  it("includes unused categories and counts current draft/private/scheduled assignments independently of the public snapshot", async () => {
    const f = await fixture();
    await PostRepo.updatePost(
      storage.db,
      f.published.id,
      {},
      expected(f.published),
      { categoryId: f.editableCategory.id },
    );
    const [draft, privatePost, scheduledPost] = await storage.db
      .insert(PostsTable)
      .values([
        { title: "Draft", slug: "draft", authorId: "owner", status: "draft" },
        {
          title: "Private",
          slug: "private",
          authorId: "owner",
          status: "published",
          visibility: "private",
        },
        {
          title: "Scheduled",
          slug: "scheduled",
          authorId: "owner",
          status: "published",
          publishedAt: new Date("2099-01-01"),
        },
      ])
      .returning();
    await storage.db.insert(PostCategoriesTable).values(
      [draft, privatePost, scheduledPost].map((post) => ({
        postId: post.id,
        categoryId: f.editableCategory.id,
      })),
    );
    expect(await getManageCategories(storage.db)).toEqual([
      { id: f.editableCategory.id, name: "Editable B", postCount: 4 },
      { id: f.publishedCategory.id, name: "Published A", postCount: 0 },
      { id: f.unusedCategory.id, name: "Unused", postCount: 0 },
    ]);
    expect(await getPublicCategories(storage.db)).toEqual([
      { id: f.publishedCategory.id, name: "Published A", postCount: 1 },
    ]);
    await storage.db
      .delete(PostsTable)
      .where(eq(PostsTable.id, privatePost.id));
    expect(await getManageCategories(storage.db)).toContainEqual({
      id: f.editableCategory.id,
      name: "Editable B",
      postCount: 3,
    });
  });

  it("rotates only affected editorial Save Tokens while preserving publication generation, timestamps and the published category through rename/delete", async () => {
    const f = await fixture();
    const unrelated = await PostRepo.insertPost(storage.db, {
      title: "Unrelated",
      slug: "unrelated",
      authorId: "owner",
    });
    await updateCategory(
      storage.db,
      f.publishedCategory.id,
      "Renamed editable category",
    );
    const renamed = await PostRepo.findPostById(storage.db, f.published.id);
    expect(renamed).toMatchObject({
      categoryId: f.publishedCategory.id,
      publicationGeneration: f.published.publicationGeneration,
      updatedAt: f.published.updatedAt,
      publicSnapshotJson: f.published.publicSnapshotJson,
    });
    expect(renamed?.saveToken).not.toBe(f.published.saveToken);
    expect(
      (await PostRepo.findPostById(storage.db, unrelated.id))?.saveToken,
    ).toBe(unrelated.saveToken);
    expect(
      await PostRepo.updatePost(
        storage.db,
        f.published.id,
        { title: "Stale rename writer" },
        expected(f.published),
      ),
    ).toBeNull();
    if (!renamed) throw new Error("Renamed Post missing");
    // A no-op category rename does not invalidate an otherwise current editor.
    await updateCategory(
      storage.db,
      f.publishedCategory.id,
      "Renamed editable category",
    );
    expect(
      (await PostRepo.findPostById(storage.db, f.published.id))?.saveToken,
    ).toBe(renamed.saveToken);
    await deleteCategory(storage.db, f.publishedCategory.id);
    const deleted = await PostRepo.findPostById(storage.db, f.published.id);
    expect(deleted).toMatchObject({
      categoryId: null,
      publicationGeneration: f.published.publicationGeneration,
      updatedAt: f.published.updatedAt,
      publicSnapshotJson: f.published.publicSnapshotJson,
    });
    expect(deleted?.saveToken).not.toBe(renamed.saveToken);
    expect(
      await PostRepo.updatePost(
        storage.db,
        f.published.id,
        { title: "Stale delete writer" },
        expected(renamed),
      ),
    ).toBeNull();
    expect(await getPublicCategories(storage.db)).toEqual([
      { id: f.publishedCategory.id, name: "Published A", postCount: 1 },
    ]);
    expect(await getManageCategories(storage.db)).not.toContainEqual(
      expect.objectContaining({ id: f.publishedCategory.id }),
    );
  });
});

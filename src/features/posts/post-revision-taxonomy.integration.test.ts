import { inArray } from "drizzle-orm";
import { createTestDb } from "tests/test-utils";
import { describe, expect, it } from "vitest";
import { PostsTable, PostTagsTable, TagsTable } from "@/lib/db/schema";
import type { PostRevisionSnapshot } from "@/lib/db/schema/post-revisions.table";
import { restorePostSnapshot } from "./data/post-revisions.data";

// Deleting tags in the same D1 batch exercises the in-transaction join rather
// than allowing a preflight read of surviving IDs to satisfy this regression.
describe("revision taxonomy restore in D1", () => {
  it.each([
    "some",
    "all",
  ] as const)("restores only surviving tags when %s historical tags disappear during the guarded batch", async (removed) => {
    const db = createTestDb();
    const [deleted, surviving, current] = await db
      .insert(TagsTable)
      .values([
        { name: "Deleted historical tag" },
        { name: "Surviving historical tag" },
        { name: "Current editorial tag" },
      ])
      .returning();
    const [post] = await db
      .insert(PostsTable)
      .values({
        title: "Current B",
        slug: "revision-taxonomy",
        status: "draft",
        publicContentJson: { type: "doc", content: [] },
      })
      .returning();
    await db
      .insert(PostTagsTable)
      .values({ postId: post.id, tagId: current.id });
    const historical: PostRevisionSnapshot = {
      title: "Historical B",
      summary: null,
      slug: post.slug,
      status: "draft",
      publishedAt: null,
      readTimeInMinutes: 1,
      contentJson: { type: "doc", content: [] },
      tagIds: [deleted.id, surviving.id],
      categoryId: null,
    };
    const deletedIds = removed === "all" ? historical.tagIds : [deleted.id];
    const restored = await restorePostSnapshot(
      db,
      {
        postId: post.id,
        snapshot: historical,
        expected: {
          authorId: null,
          generation: post.publicationGeneration,
          saveToken: post.saveToken,
        },
        backupRevision: {
          reason: "restore_backup",
          snapshotHash: "current-b-before-taxonomy-restore",
          snapshotJson: {
            ...historical,
            title: "Current B",
            tagIds: [current.id],
          },
        },
      },
      {
        before: [db.delete(TagsTable).where(inArray(TagsTable.id, deletedIds))],
      },
    );
    expect(restored?.title).toBe("Historical B");
    expect(restored?.tags.map((tag) => tag.id)).toEqual(
      removed === "all" ? [] : [surviving.id],
    );
    expect(restored?.publicationGeneration).toBe(
      post.publicationGeneration + 1,
    );
    expect(restored?.saveToken).not.toBe(post.saveToken);
    expect(restored?.publicContentJson).toEqual(post.publicContentJson);
    expect((await db.select().from(TagsTable)).map((tag) => tag.id)).toEqual(
      removed === "all" ? [current.id] : [surviving.id, current.id],
    );
  });
});

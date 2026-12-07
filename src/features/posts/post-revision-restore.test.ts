import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CategoriesTable,
  MediaReferencesTable,
  MediaReferenceSourcesTable,
  MediaReferenceStateTable,
  PostCategoriesTable,
  PostRevisionsTable,
  PostsTable,
  PostTagsTable,
  PublicPostTagsTable,
  TagsTable,
  user,
} from "@/lib/db/schema";
import { unwrap } from "@/lib/errors";
import { createNodeD1 } from "../../../tests/node-d1";
import * as RevisionRepo from "./data/post-revisions.data";
import * as PostRepo from "./data/posts.data";
import * as RevisionService from "./services/post-revisions.service";

const media = vi.hoisted(() => ({ readable: vi.fn(async () => true) }));
vi.mock("@/features/media/service/post-media-access.service", () => ({
  assertPostMediaReferencesReadable: media.readable,
  mediaOwnOrigins: () => ["https://example.com"],
}));
vi.mock("@/features/posts/data/post-media.data", () => ({
  syncPostMedia: vi.fn(async () => {}),
}));
vi.mock("@/features/search/service/search.service", () => ({
  upsert: vi.fn(async () => ({})),
  deleteIndex: vi.fn(async () => ({})),
}));
vi.mock("@/features/cache/cache.service", () => ({
  bumpVersion: vi.fn(async () => undefined),
}));
vi.mock("@/lib/invalidate", () => ({
  purgePostCDNCache: vi.fn(async () => undefined),
}));
const env = {
  ADMIN_EMAIL: "super@example.com",
  BETTER_AUTH_SECRET: "node-revision-test-secret-at-least-32-characters",
  BETTER_AUTH_URL: "https://example.com",
  GITHUB_CLIENT_ID: "test",
  GITHUB_CLIENT_SECRET: "test",
  DOMAIN: "example.com",
  ENVIRONMENT: "test",
} as Env;
let storage: ReturnType<typeof createNodeD1>;
let background: Promise<unknown>[];
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
function context(id = "owner") {
  return {
    db: storage.db,
    env,
    session: { user: { id, email: `${id}@example.com`, role: "admin" } },
    executionCtx: {
      waitUntil: (task: Promise<unknown>) => background.push(task),
    },
  } as unknown as Parameters<typeof RevisionService.restorePostRevision>[0];
}
async function fixture(includeExtraHistoricalTag = false) {
  const [category, targetCategory] = await storage.db
    .insert(CategoriesTable)
    .values([{ name: "Current" }, { name: "Target" }])
    .returning();
  const [tag, targetTag] = await storage.db
    .insert(TagsTable)
    .values([{ name: "current" }, { name: "target" }])
    .returning();
  const historicalTags = [targetTag];
  if (includeExtraHistoricalTag) {
    const [survivingTag] = await storage.db
      .insert(TagsTable)
      .values({ name: "surviving-historical" })
      .returning();
    historicalTags.push(survivingTag);
  }
  const [post] = await storage.db
    .insert(PostsTable)
    .values({
      title: "Historical",
      slug: "restore",
      contentJson: body("Historical"),
      publicContentJson: body("Separate public snapshot"),
      authorId: "owner",
      visibility: "private",
      status: "published",
      publishedAt: new Date("2020-01-01"),
    })
    .returning();
  await storage.db.insert(PostCategoriesTable).values({
    postId: post.id,
    categoryId: targetCategory.id,
    publicCategoryId: category.id,
  });
  await storage.db
    .insert(PostTagsTable)
    .values(historicalTags.map((tag) => ({ postId: post.id, tagId: tag.id })));
  const revision = unwrap(
    await RevisionService.createPostRevision(context(), {
      postId: post.id,
      reason: "publish",
    }),
  ).revision!;
  await storage.db
    .update(PostsTable)
    .set({ title: "Current", contentJson: body("Current"), status: "draft" })
    .where(eq(PostsTable.id, post.id));
  await storage.db
    .update(PostCategoriesTable)
    .set({ categoryId: category.id })
    .where(eq(PostCategoriesTable.postId, post.id));
  await storage.db
    .delete(PostTagsTable)
    .where(eq(PostTagsTable.postId, post.id));
  await storage.db
    .insert(PostTagsTable)
    .values({ postId: post.id, tagId: tag.id });
  return {
    post,
    revision,
    category,
    targetCategory,
    tag,
    targetTag,
    historicalTags,
  };
}
async function snapshot(id: number) {
  return {
    post: await PostRepo.findPostById(storage.db, id),
    categories: await storage.db.select().from(PostCategoriesTable),
    tags: await storage.db.select().from(PostTagsTable),
    publicTags: await storage.db.select().from(PublicPostTagsTable),
    revisions: await storage.db.select().from(PostRevisionsTable),
    mediaReferences: await storage.db.select().from(MediaReferencesTable),
    mediaSources: await storage.db.select().from(MediaReferenceSourcesTable),
    mediaState: await storage.db.select().from(MediaReferenceStateTable),
  };
}
beforeEach(async () => {
  storage = createNodeD1();
  background = [];
  media.readable.mockReset().mockResolvedValue(true);
  await storage.db.insert(user).values(
    ["owner", "other", "super"].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
    })),
  );
});
afterEach(async () => {
  for (let index = 0; index < background.length; index++)
    await background[index];
  storage.close();
  vi.restoreAllMocks();
});

describe("revision restore with real D1 adapter", () => {
  it("restores a status-only difference without changing the independent public snapshot", async () => {
    const f = await fixture();
    await storage.db
      .update(PostsTable)
      .set({
        title: f.revision.snapshotJson.title,
        contentJson: f.revision.snapshotJson.contentJson,
      })
      .where(eq(PostsTable.id, f.post.id));
    await storage.db
      .update(PostCategoriesTable)
      .set({ categoryId: f.targetCategory.id })
      .where(eq(PostCategoriesTable.postId, f.post.id));
    await storage.db
      .delete(PostTagsTable)
      .where(eq(PostTagsTable.postId, f.post.id));
    await storage.db
      .insert(PostTagsTable)
      .values({ postId: f.post.id, tagId: f.targetTag.id });
    const result = unwrap(
      await RevisionService.restorePostRevision(context(), {
        postId: f.post.id,
        revisionId: f.revision.id,
      }),
    );
    expect(result.restored).toBe(true);
    expect(result.post.status).toBe("published");
    expect((await PostRepo.findPostById(storage.db, f.post.id))?.status).toBe(
      "published",
    );
    expect(
      (await PostRepo.findPostById(storage.db, f.post.id))?.publicContentJson,
    ).toEqual(f.post.publicContentJson);
    expect(result.post).not.toHaveProperty("publicContentJson");
    expect(result.post).not.toHaveProperty("passwordHash");
    expect(
      unwrap(
        await RevisionService.restorePostRevision(context(), {
          postId: f.post.id,
          revisionId: f.revision.id,
        }),
      ).restored,
    ).toBe(false);
  });

  it.each([
    "owner",
    "generation",
  ] as const)("keeps every table unchanged when %s changes during media authorization", async (change) => {
    const f = await fixture();
    let before: Awaited<ReturnType<typeof snapshot>> | undefined;
    media.readable.mockImplementationOnce(async () => {
      await storage.db
        .update(PostsTable)
        .set(
          change === "owner"
            ? { authorId: "other" }
            : { publicationGeneration: 1 },
        )
        .where(eq(PostsTable.id, f.post.id));
      before = await snapshot(f.post.id);
      return true;
    });
    const result = await RevisionService.restorePostRevision(context(), {
      postId: f.post.id,
      revisionId: f.revision.id,
    });
    expect(result.error?.reason).toBe("POST_SAVE_CONFLICT");
    expect(await snapshot(f.post.id)).toEqual(before);
  });

  it("commits backup, content, tags and category together while preserving public category", async () => {
    const f = await fixture();
    const result = unwrap(
      await RevisionService.restorePostRevision(context(), {
        postId: f.post.id,
        revisionId: f.revision.id,
      }),
    );
    expect(result.post.title).toBe("Historical");
    expect(result.post.categoryId).toBe(f.targetCategory.id);
    expect(result.post.tags.map((tag) => tag.id)).toEqual([f.targetTag.id]);
    const state = await snapshot(f.post.id);
    expect(state.categories[0].publicCategoryId).toBe(f.category.id);
    expect(state.revisions).toHaveLength(2);
    expect(
      state.revisions.find((revision) => revision.reason === "restore_backup")
        ?.snapshotJson.title,
    ).toBe("Current");
  });

  it.each([
    "some",
    "all",
  ] as const)("restores surviving historical tags when %s historical tags were deleted without changing public A", async (removed) => {
    const f = await fixture(true);
    await storage.db
      .update(PostsTable)
      .set({
        publicSlug: "accepted-a",
        publicSnapshotJson: {
          version: 1,
          title: "Accepted A",
          summary: null,
          slug: "accepted-a",
          readTimeInMinutes: 1,
          publishedAt: Date.parse("2019-01-01T00:00:00Z") / 1000,
          updatedAt: Date.parse("2019-01-02T00:00:00Z") / 1000,
          contentJson: f.post.publicContentJson,
          category: { id: f.category.id, name: f.category.name },
          tags: [{ id: f.tag.id, name: f.tag.name, createdAt: 0 }],
          provenance: { metadata: "publication", body: "publication" },
        },
      })
      .where(eq(PostsTable.id, f.post.id));
    await storage.db.insert(PublicPostTagsTable).values({
      postId: f.post.id,
      tagId: f.tag.id,
      name: f.tag.name,
    });
    const deletedIds =
      removed === "all"
        ? f.historicalTags.map((tag) => tag.id)
        : [f.targetTag.id];
    await storage.db.delete(TagsTable).where(inArray(TagsTable.id, deletedIds));
    const before = await snapshot(f.post.id);
    const taxonomyBefore = await storage.db.select().from(TagsTable);
    const current = before.post!;
    const result = unwrap(
      await RevisionService.restorePostRevision(context(), {
        postId: f.post.id,
        revisionId: f.revision.id,
        saveToken: current.saveToken,
      }),
    );
    expect(result.restored).toBe(true);
    const after = await snapshot(f.post.id);
    expect(after.post?.title).toBe("Historical");
    expect(after.post?.tags.map((tag) => tag.id)).toEqual(
      f.historicalTags
        .filter((tag) => !deletedIds.includes(tag.id))
        .map((tag) => tag.id),
    );
    expect(after.post?.categoryId).toBe(f.targetCategory.id);
    expect(after.post?.saveToken).not.toBe(current.saveToken);
    expect(after.post?.publicationGeneration).toBe(
      current.publicationGeneration + 1,
    );
    expect(after.post?.publicSnapshotJson).toEqual(current.publicSnapshotJson);
    expect(after.post?.publicContentJson).toEqual(current.publicContentJson);
    expect(after.post?.publicSlug).toBe(current.publicSlug);
    expect(after.publicTags).toEqual(before.publicTags);
    expect(after.categories[0].publicCategoryId).toBe(f.category.id);
    expect(after.revisions).toHaveLength(before.revisions.length + 1);
    expect(
      after.revisions.find((revision) => revision.id === f.revision.id)
        ?.snapshotJson,
    ).toEqual(f.revision.snapshotJson);
    expect(
      after.revisions.find((revision) => revision.reason === "restore_backup")
        ?.snapshotJson.title,
    ).toBe("Current");
    expect(await storage.db.select().from(TagsTable)).toEqual(taxonomyBefore);
  });

  it("keeps the stale-token guard after a historical tag is deleted", async () => {
    const f = await fixture();
    await storage.db.delete(TagsTable).where(eq(TagsTable.id, f.targetTag.id));
    await storage.db
      .update(PostsTable)
      .set({ saveToken: "newer-editor-token" })
      .where(eq(PostsTable.id, f.post.id));
    const before = await snapshot(f.post.id);
    const result = await RevisionService.restorePostRevision(context(), {
      postId: f.post.id,
      revisionId: f.revision.id,
      saveToken: f.post.saveToken,
    });
    expect(result.error?.reason).toBe("POST_SAVE_CONFLICT");
    expect(await snapshot(f.post.id)).toEqual(before);
  });

  it("rolls back backup, tags, content and media references when a later relation statement fails", async () => {
    const f = await fixture();
    await storage.binding.exec(
      "CREATE TRIGGER fail_restore_category BEFORE UPDATE OF category_id ON post_categories BEGIN SELECT RAISE(ABORT, 'synthetic category relation failure'); END;",
    );
    const before = await snapshot(f.post.id);
    await expect(
      RevisionRepo.restorePostSnapshot(storage.db, {
        postId: f.post.id,
        snapshot: f.revision.snapshotJson,
        expected: {
          authorId: "owner",
          generation: f.post.publicationGeneration,
          saveToken: f.post.saveToken,
        },
        backupRevision: {
          reason: "restore_backup",
          snapshotJson: f.revision.snapshotJson,
          snapshotHash: "backup",
        },
      }),
    ).rejects.toThrow();
    expect(await snapshot(f.post.id)).toEqual(before);
  });
});

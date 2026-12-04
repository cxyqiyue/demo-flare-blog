import { eq } from "drizzle-orm";
import {
  createAdminTestContext,
  createMockSession,
  createTestContext,
  seedUser,
} from "tests/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as PostRepo from "@/features/posts/data/posts.data";
import * as PostService from "@/features/posts/services/posts.service";
import * as SearchService from "@/features/search/service/search.service";
import * as TagService from "@/features/tags/tags.service";
import {
  CategoriesTable,
  PostCategoriesTable,
  PostTagsTable,
} from "@/lib/db/schema";
import { unwrap } from "@/lib/errors";

const normalAdminSession = (id: string, email: string) =>
  createMockSession({
    user: { id, name: id, email, role: "admin" },
    session: { userId: id },
  });

const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

describe("atomic post editor saves", () => {
  let adminContext: ReturnType<typeof createAdminTestContext>;

  beforeEach(async () => {
    adminContext = createAdminTestContext();
    await seedUser(adminContext.db, adminContext.session.user);
  });

  async function createCategory(name: string) {
    const [category] = await adminContext.db
      .insert(CategoriesTable)
      .values({ name })
      .returning();
    return category;
  }

  async function createTag(name: string) {
    return unwrap(await TagService.createTag(adminContext, { name }));
  }

  async function createPost() {
    const { id } = await PostService.createEmptyPost(adminContext);
    unwrap(
      await PostService.updatePost(adminContext, {
        id,
        data: {
          title: "Before",
          slug: `atomic-save-${id}`,
          contentJson: body("Before body"),
        },
      }),
    );
    return id;
  }

  async function fixture() {
    const postId = await createPost();
    const currentCategory = await createCategory("Current category");
    const requestedCategory = await createCategory("Requested category");
    const currentTag = await createTag("Current tag");
    const requestedTag = await createTag("Requested tag");
    await adminContext.db.insert(PostCategoriesTable).values({
      postId,
      categoryId: currentCategory.id,
      publicCategoryId: currentCategory.id,
    });
    await adminContext.db
      .insert(PostTagsTable)
      .values({ postId, tagId: currentTag.id });
    return {
      postId,
      currentCategory,
      requestedCategory,
      currentTag,
      requestedTag,
    };
  }

  async function expectUnchanged(f: Awaited<ReturnType<typeof fixture>>) {
    const post = await PostRepo.findPostById(adminContext.db, f.postId);
    expect(post?.title).toBe("Before");
    expect(post?.contentJson).toEqual(body("Before body"));
    expect(post?.authorId).toBe(adminContext.session.user.id);
    expect(post?.status).toBe("draft");
    expect(post?.publicationGeneration).toBe(0);
    expect(post?.categoryId).toBe(f.currentCategory.id);
    expect(post?.tags.map((tag) => tag.id)).toEqual([f.currentTag.id]);
    const assignment =
      await adminContext.db.query.PostCategoriesTable.findFirst({
        where: eq(PostCategoriesTable.postId, f.postId),
      });
    expect(assignment?.publicCategoryId).toBe(f.currentCategory.id);
  }

  it("commits content, category, and tags together; an empty tag list clears tags", async () => {
    const f = await fixture();
    const saved = unwrap(
      await PostService.updatePost(adminContext, {
        id: f.postId,
        data: {
          title: "Saved together",
          contentJson: body("Saved body"),
          status: "draft",
          categoryId: f.requestedCategory.id,
          tagIds: [f.requestedTag.id, f.requestedTag.id],
        },
      }),
    );
    expect(saved.title).toBe("Saved together");
    expect(saved.contentJson).toEqual(body("Saved body"));
    expect(saved.publicationGeneration).toBe(0);
    expect(saved.categoryId).toBe(f.requestedCategory.id);
    expect(saved.tags.map((tag) => tag.id)).toEqual([f.requestedTag.id]);
    const assignment =
      await adminContext.db.query.PostCategoriesTable.findFirst({
        where: eq(PostCategoriesTable.postId, f.postId),
      });
    expect(assignment?.publicCategoryId).toBe(f.currentCategory.id);

    unwrap(
      await PostService.updatePost(adminContext, {
        id: f.postId,
        data: { tagIds: [], categoryId: null },
      }),
    );
    const cleared = await PostRepo.findPostById(adminContext.db, f.postId);
    expect(cleared?.tags).toEqual([]);
    expect(cleared?.categoryId).toBeNull();
    expect(cleared?.contentJson).toEqual(body("Saved body"));
  });

  it("inserts the first category assignment while matching a null author", async () => {
    const postId = await createPost();
    await PostRepo.updatePost(adminContext.db, postId, { authorId: null });
    const category = await createCategory("First category");
    const tag = await createTag("First tag");
    const saved = unwrap(
      await PostService.updatePost(adminContext, {
        id: postId,
        data: {
          authorId: adminContext.session.user.id,
          contentJson: body("First assignment body"),
          categoryId: category.id,
          tagIds: [tag.id],
        },
      }),
    );
    expect(saved.authorId).toBe(adminContext.session.user.id);
    expect(saved.contentJson).toEqual(body("First assignment body"));
    expect(saved.categoryId).toBe(category.id);
    expect(saved.tags.map((entry) => entry.id)).toEqual([tag.id]);
    const assignment =
      await adminContext.db.query.PostCategoriesTable.findFirst({
        where: eq(PostCategoriesTable.postId, postId),
      });
    expect(assignment?.publicCategoryId).toBeNull();
  });

  it("does not write category or tags when post business validation fails", async () => {
    const f = await fixture();
    const result = await PostService.updatePost(adminContext, {
      id: f.postId,
      data: {
        title: "Must not save",
        contentJson: body("Must not save body"),
        visibility: "password",
        password: "",
        categoryId: f.requestedCategory.id,
        tagIds: [f.requestedTag.id],
      },
    });
    expect(result.error?.reason).toBe("PASSWORD_REQUIRED");
    await expectUnchanged(f);
  });

  it("rejects an invalid-tag guard without changing content, category, or tags", async () => {
    const f = await fixture();
    const result = await PostService.updatePost(adminContext, {
      id: f.postId,
      data: {
        title: "Must roll back",
        contentJson: body("Must roll back body"),
        categoryId: f.requestedCategory.id,
        tagIds: [f.requestedTag.id, 999_999_999],
      },
    });
    expect(result.error?.reason).toBe("POST_SAVE_CONFLICT");
    await expectUnchanged(f);
  });

  it("rolls back changed relations when the final post update fails", async () => {
    const f = await fixture();
    await expect(
      PostService.updatePost(adminContext, {
        id: f.postId,
        data: {
          title: "Must roll back",
          contentJson: body("Must roll back body"),
          authorId: "missing-author",
          categoryId: f.requestedCategory.id,
          tagIds: [f.requestedTag.id],
        },
      }),
    ).rejects.toThrow();
    await expectUnchanged(f);
  });

  it.each([
    "owner",
    "generation",
  ] as const)("does not write relations when the expected %s is stale", async (staleField) => {
    const f = await fixture();
    const post = await PostRepo.findPostById(adminContext.db, f.postId);
    if (!post) throw new Error("Expected test post");
    const result = await PostRepo.updatePost(
      adminContext.db,
      f.postId,
      { title: "Must not save", contentJson: body("Stale body") },
      {
        authorId: staleField === "owner" ? "old-owner" : post.authorId,
        generation:
          post.publicationGeneration + (staleField === "generation" ? 1 : 0),
      },
      { categoryId: f.requestedCategory.id, tagIds: [f.requestedTag.id] },
    );
    expect(result).toBeNull();
    await expectUnchanged(f);
  });

  it("commits relations when status and author change and indexes the saved tags", async () => {
    const f = await fixture();
    const nextOwner = normalAdminSession("next-owner", "next@example.com");
    await seedUser(adminContext.db, nextOwner.user);
    const before = await PostRepo.findPostById(adminContext.db, f.postId);
    if (!before) throw new Error("Expected test post");
    const index = vi
      .spyOn(SearchService, "upsert")
      .mockResolvedValue({ id: f.postId });
    const saved = unwrap(
      await PostService.updatePost(adminContext, {
        id: f.postId,
        data: {
          status: "published",
          publishedAt: new Date("2020-01-01T00:00:00.000Z"),
          authorId: nextOwner.user.id,
          categoryId: f.requestedCategory.id,
          tagIds: [f.requestedTag.id],
        },
      }),
    );
    expect(saved.status).toBe("published");
    expect(saved.authorId).toBe(nextOwner.user.id);
    expect(saved.publicationGeneration).toBe(before.publicationGeneration + 1);
    expect(saved.categoryId).toBe(f.requestedCategory.id);
    expect(saved.tags.map((tag) => tag.id)).toEqual([f.requestedTag.id]);
    // updatePost does not execute background publication; assert the immediate
    // index payload without assuming that a public content snapshot was made.
    expect(index).toHaveBeenCalledExactlyOnceWith(
      adminContext,
      expect.objectContaining({ tags: [f.requestedTag.name] }),
      { immediate: true, generation: saved.publicationGeneration },
    );

    const draft = unwrap(
      await PostService.updatePost(adminContext, {
        id: f.postId,
        data: { status: "draft", categoryId: null, tagIds: [] },
      }),
    );
    expect(draft.status).toBe("draft");
    expect(draft.publicationGeneration).toBe(saved.publicationGeneration + 1);
    expect(draft.categoryId).toBeNull();
    expect(draft.tags).toEqual([]);
  });

  it("allows a normal admin to save unchanged tags but denies tag changes and other authors' posts", async () => {
    const ownerSession = normalAdminSession(
      "normal-owner",
      "owner@example.com",
    );
    const ownerContext = createTestContext({ session: ownerSession });
    await seedUser(ownerContext.db, ownerSession.user);
    const { id } = await PostService.createEmptyPost(ownerContext);
    const initialTag = await createTag("Normal admin tag");
    await adminContext.db
      .insert(PostTagsTable)
      .values({ postId: id, tagId: initialTag.id });

    const unchanged = await PostService.updatePost(ownerContext, {
      id,
      data: { title: "Owner edit", tagIds: [initialTag.id, initialTag.id] },
    });
    expect(unchanged.error).toBeNull();

    const changedTag = await createTag("Other tag");
    const forbiddenTags = await PostService.updatePost(ownerContext, {
      id,
      data: { title: "Forbidden tag edit", tagIds: [changedTag.id] },
    });
    expect(forbiddenTags.error?.reason).toBe("PERMISSION_DENIED");
    const forbiddenClear = await PostService.updatePost(ownerContext, {
      id,
      data: { title: "Forbidden tag removal", tagIds: [] },
    });
    expect(forbiddenClear.error?.reason).toBe("PERMISSION_DENIED");
    const otherSession = normalAdminSession(
      "different-admin",
      "other@example.com",
    );
    const otherContext = createTestContext({ session: otherSession });
    await seedUser(otherContext.db, otherSession.user);
    const forbiddenPost = await PostService.updatePost(otherContext, {
      id,
      data: { title: "Other author edit", tagIds: [initialTag.id] },
    });
    expect(forbiddenPost.error?.reason).toBe("PERMISSION_DENIED");
    const stored = await PostRepo.findPostById(ownerContext.db, id);
    expect(stored?.title).toBe("Owner edit");
    expect(stored?.tags.map((tag) => tag.id)).toEqual([initialTag.id]);

    unwrap(
      await PostService.updatePost(ownerContext, {
        id,
        data: { title: "Omitted tags" },
      }),
    );
    expect((await PostRepo.findPostById(ownerContext.db, id))?.tags).toEqual(
      stored?.tags,
    );
  });
});

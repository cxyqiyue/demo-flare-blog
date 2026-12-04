import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import {
  createAdminTestContext,
  createMockExecutionCtx,
  createTestContext,
  drainTestExecutionContexts,
  seedUser,
  testRequest,
  waitForBackgroundTasks,
} from "tests/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as CacheService from "@/features/cache/cache.service";
import postsListRoute from "@/features/posts/api/hono/posts.list.route";
import * as PostRepo from "@/features/posts/data/posts.data";
import {
  GetPostsCursorInputSchema,
  POSTS_CACHE_KEYS,
  PostListResponseSchema,
} from "@/features/posts/schema/posts.schema";
import * as PostRevisionService from "@/features/posts/services/post-revisions.service";
import * as PostService from "@/features/posts/services/posts.service";
import { calculatePostHash } from "@/features/posts/utils/sync";
import { PostAutoSnapshotWorkflow } from "@/features/posts/workflows/post-auto-snapshot";
import { PostProcessWorkflow } from "@/features/posts/workflows/post-process";
import * as TagService from "@/features/tags/tags.service";
import { PostRevisionsTable, PostsTable } from "@/lib/db/schema";
import { type Duration, ms } from "@/lib/duration";
import { unwrap } from "@/lib/errors";

describe("Posts Integration", () => {
  let adminContext: ReturnType<typeof createAdminTestContext>;

  beforeEach(async () => {
    adminContext = createAdminTestContext();
    await seedUser(adminContext.db, adminContext.session.user);
  });

  const updatePost = async (
    input: Parameters<typeof PostService.updatePost>[1],
  ) => unwrap(await PostService.updatePost(adminContext, input));

  const publishPost = async (id: number) =>
    unwrap(
      await PostService.startPostProcessWorkflow(adminContext, {
        id,
        status: "published",
        clientToday: new Date().toISOString().slice(0, 10),
      }),
    );

  const createPublishedPost = async (title: string, slug: string) => {
    const { id } = await PostService.createEmptyPost(adminContext);
    await updatePost({
      id,
      data: {
        title,
        slug,
        status: "published",
        publishedAt: new Date(),
      },
    });
    return id;
  };

  describe("Post CRUD", () => {
    it("exposes the first published image as a privacy-safe post-list cover", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Post with an image cover",
          slug: "post-with-an-image-cover",
          status: "published",
          publishedAt: new Date(),
          contentJson: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
              {
                type: "image",
                attrs: { src: "https://images.example/first.webp" },
              },
              {
                type: "image",
                attrs: { src: "https://images.example/second.webp" },
              },
            ],
          },
        },
      });
      unwrap(
        await PostService.startPostProcessWorkflow(adminContext, {
          id,
          status: "published",
          clientToday: new Date().toISOString().slice(0, 10),
        }),
      );
      await waitForBackgroundTasks(adminContext.executionCtx);
      const result = await PostService.getPublicPostsPage(createTestContext(), {
        limit: 12,
      });
      expect(result.items.find((post) => post.id === id)?.coverImage).toBe(
        "https://images.example/first.webp",
      );
    });

    it("should create an empty draft post", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      expect(id).toBeDefined();

      const post = await PostService.findPostById(adminContext, { id });
      expect(post).not.toBeNull();
      expect(post?.status).toBe("draft");
      expect(post?.title).toBe("");
    });

    it("should update a post with content", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);

      const updatedPost = await updatePost({
        id,
        data: {
          title: "Updated Title",
          slug: "updated-title",
          contentJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Hello World" }],
              },
            ],
          },
          status: "published",
          publishedAt: new Date(),
        },
      });

      expect(updatedPost).not.toBeNull();
      expect(updatedPost.title).toBe("Updated Title");
      expect(updatedPost.slug).toBe("updated-title");
      expect(updatedPost.status).toBe("published");
    });

    it("should find a published post by slug", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Public Post",
          slug: "public-post",
          status: "published",
          publishedAt: new Date(),
        },
      });

      // 等待 waitUntil 完成（缓存写入）
      await waitForBackgroundTasks(adminContext.executionCtx);

      const post = await PostService.findPostBySlug(adminContext, {
        slug: "public-post",
      });

      expect(post).not.toBeNull();
      expect(post?.id).toBe(id);
      expect(post?.title).toBe("Public Post");
    });

    it("does not expose editable content when a published snapshot is missing", async () => {
      const publicContext = createTestContext();
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Legacy Snapshot",
          slug: "legacy-snapshot",
          status: "published",
          publishedAt: new Date(),
          contentJson: {
            type: "doc",
            content: [
              {
                type: "codeBlock",
                attrs: { language: "ts" },
                content: [{ type: "text", text: "const answer = 42;" }],
              },
            ],
          },
        },
      });
      // Explicit legacy fixture: ordinary publishing now captures this body.
      await adminContext.db
        .update(PostsTable)
        .set({ publicContentJson: null })
        .where(eq(PostsTable.id, id));
      const beforeRead = await adminContext.db.query.PostsTable.findFirst({
        where: eq(PostsTable.id, id),
      });

      const post = await PostService.findPostBySlug(publicContext, {
        slug: "legacy-snapshot",
      });
      expect(post).not.toBeNull();

      await waitForBackgroundTasks(publicContext.executionCtx);

      const storedPost = await adminContext.db.query.PostsTable.findFirst({
        where: eq(PostsTable.id, id),
      });
      expect(post?.contentJson).toBeNull();
      expect(storedPost?.publicContentJson).toBeNull();
      expect(storedPost?.updatedAt?.getTime()).toBe(
        beforeRead?.updatedAt?.getTime(),
      );
    });

    it("should delete a post", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: { title: "To Delete", slug: "to-delete" },
      });

      await PostService.deletePost(adminContext, { id });

      const deletedPost = await PostService.findPostById(adminContext, { id });
      expect(deletedPost).toBeNull();
    });
  });

  describe("Slug Generation", () => {
    it("should generate a unique slug when there is a collision", async () => {
      const post1 = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: post1.id,
        data: { title: "Collision", slug: "collision" },
      });

      const { slug } = await PostService.generateSlug(adminContext, {
        title: "Collision",
      });

      expect(slug).toBe("collision-1");
    });

    it("should generate incrementing slugs for multiple collisions", async () => {
      const post1 = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: post1.id,
        data: { title: "Test", slug: "test" },
      });

      const post2 = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: post2.id,
        data: { title: "Test", slug: "test-1" },
      });

      const { slug } = await PostService.generateSlug(adminContext, {
        title: "Test",
      });

      expect(slug).toBe("test-2");
    });
  });

  describe("Cache Behavior", () => {
    it("should cache post by slug after first fetch", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Cached Post",
          slug: "cached-post",
          status: "published",
          publishedAt: new Date(),
        },
      });

      // First fetch - cache MISS
      const post1 = await PostService.findPostBySlug(adminContext, {
        slug: "cached-post",
      });
      expect(post1).not.toBeNull();

      // 等待缓存写入完成
      await waitForBackgroundTasks(adminContext.executionCtx);

      // 文章详情负载不再落入 KV（改为边缘缓存），仅保留版本指针
      const version = await CacheService.getVersion(
        adminContext,
        "posts:detail",
      );
      const cacheKey = `${version}:post:cached-post`;
      const cachedData = await env.KV.get(cacheKey, "json");
      expect(cachedData).toBeNull();

      // 第二次读取仍能拿到同一篇文章
      const post2 = await PostService.findPostBySlug(adminContext, {
        slug: "cached-post",
      });
      expect(post2?.id).toBe(post1?.id);
      expect(post2?.title).toBe(post1?.title);
    });

    it("should invalidate cache when version is bumped", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Version Test",
          slug: "version-test",
          status: "published",
          publishedAt: new Date(),
        },
      });

      // First fetch to populate cache
      await PostService.findPostBySlug(adminContext, { slug: "version-test" });
      await waitForBackgroundTasks(adminContext.executionCtx);

      // Publishing already rotates the generation; a later bump must rotate it again.
      const oldVersion = await CacheService.getVersion(
        adminContext,
        "posts:detail",
      );
      expect(oldVersion).not.toBe("v0");

      // One rotation must make the old cache generation unreachable
      await CacheService.bumpVersion(adminContext, "posts:detail");

      const newVersion = await CacheService.getVersion(
        adminContext,
        "posts:detail",
      );
      expect(newVersion).not.toBe(oldVersion);

      // New cache key doesn't exist yet (old one is stale)
      const newCacheKey = `${newVersion}:post:version-test`;
      const newCachedData = await env.KV.get(newCacheKey, "json");
      expect(newCachedData).toBeNull();
    });

    it("should use isolated storage for each test", async () => {
      // Verify KV is clean at the start of this test
      const version = await CacheService.getVersion(
        adminContext,
        "posts:detail",
      );
      expect(version).toBe("v0");
    });
  });

  describe("Post Pagination (getPostsCursor)", () => {
    const seedAllTagPosts = async () => {
      const allTag = unwrap(
        await TagService.createTag(adminContext, { name: "all" }),
      );
      const taggedPostId = await createPublishedPost(
        "Tagged All Post",
        "tagged-all-post",
      );
      await TagService.setPostTags(adminContext, {
        postId: taggedPostId,
        tagIds: [allTag.id],
      });
      await publishPost(taggedPostId);
      await createPublishedPost("Untagged Post", "untagged-post");
    };

    it("should normalize an exact empty Tag filter to no filter", () => {
      const input = GetPostsCursorInputSchema.parse({ tagName: "" });

      expect(input.tagName).toBeUndefined();
    });

    it("should read fresh published metadata with an empty Tag filter", async () => {
      const initialPublicContext = createTestContext();
      const emptyList = await PostService.getPostsCursor(
        initialPublicContext,
        {},
      );
      expect(emptyList.items).toEqual([]);
      await waitForBackgroundTasks(initialPublicContext.executionCtx);

      await createPublishedPost("New Post", "new-post");

      const emptyTagList = await PostService.getPostsCursor(
        createTestContext(),
        { tagName: "" },
      );

      expect(emptyTagList.items.map((post) => post.slug)).toEqual(["new-post"]);
      const unfiltered = await PostService.getPostsCursor(
        createTestContext(),
        {},
      );
      expect(emptyTagList.items).toEqual(unfiltered.items);
    });

    it("should keep a real Tag named all distinct from the unfiltered list", async () => {
      const publicContext = createTestContext();
      await seedAllTagPosts();

      const unfiltered = await PostService.getPostsCursor(publicContext, {});
      expect(unfiltered.items).toHaveLength(2);
      await waitForBackgroundTasks(publicContext.executionCtx);

      const filtered = await PostService.getPostsCursor(createTestContext(), {
        tagName: "all",
      });

      expect(filtered.items.map((post) => post.slug)).toEqual([
        "tagged-all-post",
      ]);
    });

    it("should keep the unfiltered list distinct after caching a real Tag named all", async () => {
      const publicContext = createTestContext();
      await seedAllTagPosts();

      const filtered = await PostService.getPostsCursor(publicContext, {
        tagName: "all",
      });
      expect(filtered.items.map((post) => post.slug)).toEqual([
        "tagged-all-post",
      ]);
      await waitForBackgroundTasks(publicContext.executionCtx);

      const unfiltered = await PostService.getPostsCursor(
        createTestContext(),
        {},
      );
      expect(unfiltered.items.map((post) => post.slug).sort()).toEqual([
        "tagged-all-post",
        "untagged-post",
      ]);
    });

    it("should read the current Post list from D1 when the generation cannot be read", async () => {
      const publicContext = createTestContext();
      await createPublishedPost("Fresh Post", "fresh-post");
      await publicContext.env.KV.put(
        [...POSTS_CACHE_KEYS.list("v0", 10, 0), "first-image"].join(":"),
        JSON.stringify({ items: [], nextCursor: null }),
      );
      vi.spyOn(publicContext.env.KV, "get").mockRejectedValueOnce(
        new Error("KV unavailable"),
      );

      const result = await PostService.getPostsCursor(publicContext, {});

      expect(result.items.map((post) => post.slug)).toEqual(["fresh-post"]);
    });

    it("should get posts with cursor pagination", async () => {
      const publicContext = createTestContext();
      const basePublishedAt = new Date("2026-01-01T12:00:00.000Z");

      // Create 5 published posts
      for (let i = 1; i <= 5; i++) {
        const { id } = await PostService.createEmptyPost(adminContext);
        await updatePost({
          id,
          data: {
            title: `Post ${i}`,
            slug: `post-${i}`,
            status: "published",
            // PostsTable stores timestamps with second precision, so use
            // deterministic minute-level gaps to avoid flaky ordering.
            publishedAt: new Date(
              basePublishedAt.getTime() - (i - 1) * 60 * 1000,
            ),
          },
        });
      }

      // First page with limit 3
      const page1 = await PostService.getPostsCursor(publicContext, {
        limit: 3,
      });

      expect(page1.items).toHaveLength(3);
      expect(page1.nextCursor).not.toBeNull();
      expect(page1.items[0].title).toBe("Post 1"); // Most recent first

      // Second page using cursor
      const page2 = await PostService.getPostsCursor(publicContext, {
        limit: 3,
        cursor: page1.nextCursor!,
      });

      expect(page2.items).toHaveLength(2);
      expect(page2.nextCursor).toBeNull(); // No more pages
    });

    it("should filter posts by tag name", async () => {
      const publicContext = createTestContext();

      // Create a tag
      const tag = unwrap(
        await TagService.createTag(adminContext, {
          name: "TypeScript",
        }),
      );

      // Create 2 posts, only 1 with the tag
      const { id: post1Id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: post1Id,
        data: {
          title: "TypeScript Post",
          slug: "ts-post",
          status: "published",
          publishedAt: new Date(),
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: post1Id,
        tagIds: [tag.id],
      });
      await publishPost(post1Id);

      const { id: post2Id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: post2Id,
        data: {
          title: "JavaScript Post",
          slug: "js-post",
          status: "published",
          publishedAt: new Date(),
        },
      });

      // Filter by tag
      const result = await PostService.getPostsCursor(publicContext, {
        tagName: "TypeScript",
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].title).toBe("TypeScript Post");
    });

    it("should show post whose publishedAt is today (UTC) even if stored time is later in the day", async () => {
      const publicContext = createTestContext();

      // Simulate the editor bug scenario: user selects "today" which stores as noon UTC
      // (new Date(`${dateStr}T12:00:00Z`)), but current UTC time may be before noon.
      // We use end-of-day to reliably ensure the stored time is "future" within today.
      const todayUTC = new Date().toISOString().slice(0, 10);
      const endOfTodayUTC = new Date(`${todayUTC}T23:59:59Z`);

      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Today Post",
          slug: "today-post",
          status: "published",
          publishedAt: endOfTodayUTC,
        },
      });

      const result = await PostService.getPostsCursor(publicContext, {});

      // Should be visible because the publishedAt DATE equals today,
      // even though the stored time (23:59:59Z) is technically in the future
      expect(result.items).toHaveLength(1);
      expect(result.items[0].title).toBe("Today Post");
    });

    it("should return empty when no posts match tag", async () => {
      const publicContext = createTestContext();

      // Create a post without tags
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "No Tag Post",
          slug: "no-tag-post",
          status: "published",
          publishedAt: new Date(),
        },
      });

      const result = await PostService.getPostsCursor(publicContext, {
        tagName: "NonExistentTag",
      });

      expect(result.items).toHaveLength(0);
      expect(result.nextCursor).toBeNull();
    });

    it("should include tags in paginated results", async () => {
      const publicContext = createTestContext();

      // Create tags
      const tag1 = unwrap(
        await TagService.createTag(adminContext, { name: "React" }),
      );
      const tag2 = unwrap(
        await TagService.createTag(adminContext, { name: "Vue" }),
      );

      // Create post with multiple tags
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Frontend Post",
          slug: "frontend-post",
          status: "published",
          publishedAt: new Date(),
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: id,
        tagIds: [tag1.id, tag2.id],
      });
      await publishPost(id);

      const result = await PostService.getPostsCursor(publicContext, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0].tags).toHaveLength(2);
      expect(result.items[0].tags?.map((t) => t.name)).toContain("React");
      expect(result.items[0].tags?.map((t) => t.name)).toContain("Vue");
    });
  });

  describe("Pinned Posts (Home Page)", () => {
    const seedPinnedScenario = async () => {
      const base = new Date("2026-01-10T12:00:00.000Z");
      // Post A (newest), Post B (middle), Post C (oldest)
      const ids: Array<number> = [];
      for (const [i, [title, slug]] of [
        ["Post A", "pinned-post-a"],
        ["Post B", "pinned-post-b"],
        ["Post C", "pinned-post-c"],
      ].entries()) {
        const { id } = await PostService.createEmptyPost(adminContext);
        await updatePost({
          id,
          data: {
            title,
            slug,
            status: "published",
            publishedAt: new Date(base.getTime() - i * 60 * 1000),
          },
        });
        ids.push(id);
      }
      return ids; // [postAId, postBId, postCId]
    };

    it("should show the pinned post at the top of the first page and exclude it from the regular list", async () => {
      const [, postBId] = await seedPinnedScenario();
      await updatePost({
        id: postBId,
        data: { pinnedAt: new Date() },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      const page1 = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 0,
        limit: 1,
      });
      expect(page1.items.map((p) => p.slug)).toEqual([
        "pinned-post-b",
        "pinned-post-a",
      ]);
      expect(page1.total).toBe(2); // pinned post is not counted as a regular post
      expect(page1.hasNextPage).toBe(true);

      const page2 = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 1,
        limit: 1,
      });
      expect(page2.items.map((p) => p.slug)).toEqual(["pinned-post-c"]);
      expect(page2.hasNextPage).toBe(false);

      const page3 = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 2,
        limit: 1,
      });
      expect(page3.items.map((p) => p.slug)).toEqual([]);
      expect(page3.hasNextPage).toBe(false);

      // The pinned post appears exactly once across all pages
      const allSlugs = [...page1.items, ...page2.items, ...page3.items].map(
        (p) => p.slug,
      );
      expect(allSlugs.filter((slug) => slug === "pinned-post-b")).toHaveLength(
        1,
      );
    });

    it("should allow multiple pinned posts ordered by pin time (newest first)", async () => {
      const [postAId, postBId, postCId] = await seedPinnedScenario();

      // Pin B first, then A, then C (C newest, B oldest)
      const base = new Date();
      await updatePost({
        id: postBId,
        data: { pinnedAt: new Date(base.getTime() - 2 * 60 * 1000) },
      });
      await updatePost({
        id: postAId,
        data: { pinnedAt: new Date(base.getTime() - 60 * 1000) },
      });
      await updatePost({
        id: postCId,
        data: { pinnedAt: new Date(base.getTime()) },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      // All three posts are pinned, so the regular list is empty and the
      // pinned posts are ordered by pinnedAt DESC (newest pin first).
      const page1 = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 0,
        limit: 10,
      });
      expect(page1.items.map((p) => p.slug)).toEqual([
        "pinned-post-c",
        "pinned-post-a",
        "pinned-post-b",
      ]);
      expect(page1.total).toBe(0);
      expect(page1.hasNextPage).toBe(false);

      // Unpinning one post leaves the remaining pins ordered by pin time
      await updatePost({
        id: postCId,
        data: { pinnedAt: null },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      const page2 = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 0,
        limit: 10,
      });
      // C is unpinned, so it returns to the regular list after the pinned ones
      expect(page2.items.map((p) => p.slug)).toEqual([
        "pinned-post-a",
        "pinned-post-b",
        "pinned-post-c",
      ]);
      expect(page2.total).toBe(1); // pinned-post-c becomes a regular post
      expect(page2.hasNextPage).toBe(false);
    });

    it("counts pinned posts toward the page limit without skipping regular posts", async () => {
      const [, postBId, postCId] = await seedPinnedScenario();
      await updatePost({
        id: postBId,
        data: { pinnedAt: new Date("2026-02-02T00:00:00Z") },
      });
      await updatePost({
        id: postCId,
        data: { pinnedAt: new Date("2026-02-01T00:00:00Z") },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      const context = createTestContext();
      const first = await PostService.getPublicPostsPage(context, {
        offset: 0,
        limit: 2,
        paginatePinned: "true",
      });
      const last = await PostService.getPublicPostsPage(context, {
        offset: 2,
        limit: 2,
        paginatePinned: "true",
      });

      expect(first.items.map((post) => post.slug)).toEqual([
        "pinned-post-b",
        "pinned-post-c",
      ]);
      expect(first.total).toBe(3);
      expect(first.hasNextPage).toBe(true);
      expect(last.items.map((post) => post.slug)).toEqual(["pinned-post-a"]);
      expect(last.hasNextPage).toBe(false);
    });

    it("should invalidate the home page list cache when the pin changes", async () => {
      const [, postBId] = await seedPinnedScenario();

      const before = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 0,
        limit: 1,
      });
      expect(before.items.map((p) => p.slug)).toEqual(["pinned-post-a"]);
      await waitForBackgroundTasks(adminContext.executionCtx);

      const oldVersion = await CacheService.getVersion(
        adminContext,
        "posts:list",
      );

      await updatePost({
        id: postBId,
        data: { pinnedAt: new Date() },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      const newVersion = await CacheService.getVersion(
        adminContext,
        "posts:list",
      );
      expect(newVersion).not.toBe(oldVersion);

      const after = await PostService.getPublicPostsPage(createTestContext(), {
        offset: 0,
        limit: 1,
      });
      expect(after.items.map((p) => p.slug)).toEqual([
        "pinned-post-b",
        "pinned-post-a",
      ]);
    });

    it("should not affect the /posts cursor list ordering", async () => {
      const [, postBId] = await seedPinnedScenario();
      await updatePost({
        id: postBId,
        data: { pinnedAt: new Date() },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      const result = await PostService.getPostsCursor(createTestContext(), {});
      // Pinned post stays in its publish-time position on the /posts page
      expect(result.items.map((p) => p.slug)).toEqual([
        "pinned-post-a",
        "pinned-post-b",
        "pinned-post-c",
      ]);
    });
  });

  describe("Admin Operations", () => {
    it("should get posts for admin with status filter", async () => {
      // Create draft and published posts
      const { id: draftId } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: draftId,
        data: { title: "Draft Post", slug: "draft-post", status: "draft" },
      });

      const { id: pubId } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: pubId,
        data: {
          title: "Published Post",
          slug: "pub-post",
          status: "published",
          publishedAt: new Date(),
        },
      });

      // Filter by draft status
      const drafts = await PostService.getPosts(adminContext, {
        status: "draft",
      });
      expect(drafts).toHaveLength(1);
      expect(drafts[0].title).toBe("Draft Post");

      // Filter by published status
      const published = await PostService.getPosts(adminContext, {
        status: "published",
      });
      expect(published).toHaveLength(1);
      expect(published[0].title).toBe("Published Post");
    });

    it("should search posts by title keyword", async () => {
      // Create posts with different titles
      const { id: id1 } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: id1,
        data: { title: "Learn TypeScript", slug: "learn-ts" },
      });

      const { id: id2 } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: id2,
        data: { title: "Learn JavaScript", slug: "learn-js" },
      });

      const { id: id3 } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: id3,
        data: { title: "Python Guide", slug: "python-guide" },
      });

      // Search for "Learn"
      const results = await PostService.getPosts(adminContext, {
        search: "Learn",
      });

      expect(results).toHaveLength(2);
      expect(results.map((p) => p.title)).toContain("Learn TypeScript");
      expect(results.map((p) => p.title)).toContain("Learn JavaScript");
    });

    it("should count posts with filters", async () => {
      // Create mixed posts
      for (let i = 0; i < 3; i++) {
        const { id } = await PostService.createEmptyPost(adminContext);
        await updatePost({
          id,
          data: {
            title: `Draft ${i}`,
            slug: `draft-${i}`,
            status: "draft",
          },
        });
      }

      for (let i = 0; i < 2; i++) {
        const { id } = await PostService.createEmptyPost(adminContext);
        await updatePost({
          id,
          data: {
            title: `Published ${i}`,
            slug: `published-${i}`,
            status: "published",
            publishedAt: new Date(),
          },
        });
      }

      const draftCount = await PostService.getPostsCount(adminContext, {
        status: "draft",
      });
      expect(draftCount).toBe(3);

      const publishedCount = await PostService.getPostsCount(adminContext, {
        status: "published",
      });
      expect(publishedCount).toBe(2);

      const totalCount = await PostService.getPostsCount(adminContext, {});
      expect(totalCount).toBe(5);
    });

    it("should find post by slug for admin including drafts", async () => {
      // Create a draft post
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Secret Draft",
          slug: "secret-draft",
          status: "draft",
        },
      });

      // Admin should find it
      const adminResult = await PostService.findPostBySlugAdmin(adminContext, {
        slug: "secret-draft",
      });
      expect(adminResult).not.toBeNull();
      expect(adminResult?.title).toBe("Secret Draft");

      // Public API should NOT find it
      const publicContext = createTestContext();
      const publicResult = await PostService.findPostBySlug(publicContext, {
        slug: "secret-draft",
      });
      expect(publicResult).toBeNull();
    });
  });

  describe("Workflow Integration", () => {
    it("should trigger POST_PROCESS_WORKFLOW when startPostProcessWorkflow called", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id,
        data: {
          title: "Workflow Test",
          slug: "workflow-test",
          status: "published",
          publishedAt: new Date(),
        },
      });

      await PostService.startPostProcessWorkflow(adminContext, {
        id,
        status: "published",
        clientToday: new Date().toISOString().slice(0, 10),
      });

      expect(
        adminContext.env.POST_PROCESS_WORKFLOW.create,
      ).toHaveBeenCalledWith({
        params: {
          postId: id,
          isPublished: true,
          publishedAt: expect.any(String),
          isFuturePost: false,
          generation: expect.any(Number),
        },
      });
    });

    it("should auto-set publishedAt when publishing for the first time", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);

      // Update to published WITHOUT setting publishedAt
      await updatePost({
        id,
        data: {
          title: "Auto Publish Date",
          slug: "auto-publish-date",
          status: "published",
          // No publishedAt set
        },
      });

      // Trigger workflow - this should auto-set publishedAt
      await PostService.startPostProcessWorkflow(adminContext, {
        id,
        status: "published",
        clientToday: new Date().toISOString().slice(0, 10),
      });

      // Verify publishedAt was set
      const post = await PostService.findPostById(adminContext, { id });
      expect(post?.publishedAt).not.toBeNull();
    });
  });

  describe("Related Posts", () => {
    it("should return related posts ranked by tag match count", async () => {
      const publicContext = createTestContext();

      // 1. Create Tags
      const tag1 = unwrap(
        await TagService.createTag(adminContext, { name: "Tag1" }),
      );
      const tag2 = unwrap(
        await TagService.createTag(adminContext, { name: "Tag2" }),
      );
      const tag3 = unwrap(
        await TagService.createTag(adminContext, { name: "Tag3" }),
      );

      // 2. Create Main Post (Tags: T1, T2)
      const { id: mainId } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: mainId,
        data: {
          title: "Main Post",
          slug: "main-post",
          status: "published",
          publishedAt: new Date(),
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: mainId,
        tagIds: [tag1.id, tag2.id],
      });
      await publishPost(mainId);

      // 3. Create High Relevance Post (Tags: T1, T2) -> 2 matches
      const { id: highId } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: highId,
        data: {
          title: "High Relevance",
          slug: "high-rel",
          status: "published",
          publishedAt: new Date(),
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: highId,
        tagIds: [tag1.id, tag2.id],
      });
      await publishPost(highId);

      // 4. Create Low Relevance Post (Tags: T1) -> 1 match
      const { id: lowId } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: lowId,
        data: {
          title: "Low Relevance",
          slug: "low-rel",
          status: "published",
          publishedAt: new Date(),
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: lowId,
        tagIds: [tag1.id],
      });
      await publishPost(lowId);

      // 5. Create Unrelated Post (Tags: T3) -> 0 matches
      const { id: unrelatedId } =
        await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: unrelatedId,
        data: {
          title: "Unrelated",
          slug: "unrelated",
          status: "published",
          publishedAt: new Date(),
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: unrelatedId,
        tagIds: [tag3.id],
      });
      await publishPost(unrelatedId);

      // 6. Create Draft Post (Tags: T1, T2) -> High match but draft
      const { id: draftId } = await PostService.createEmptyPost(adminContext);
      await updatePost({
        id: draftId,
        data: {
          title: "Draft High Rel",
          slug: "draft-rel",
          status: "draft", // Should be ignored
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: draftId,
        tagIds: [tag1.id, tag2.id],
      });

      // Act: Get Related Posts
      const related = await PostService.getRelatedPosts(publicContext, {
        slug: "main-post",
        limit: 10,
      });

      // Assert
      expect(related).toHaveLength(2);

      // Rank 1: High Relevance (2 matches)
      expect(related[0].title).toBe("High Relevance");
      expect(related[0].id).toBe(highId);

      // Rank 2: Low Relevance (1 match)
      expect(related[1].title).toBe("Low Relevance");
      expect(related[1].id).toBe(lowId);

      // Verify Exclusions
      const ids = related.map((p) => p.id);
      expect(ids).not.toContain(unrelatedId);
      expect(ids).not.toContain(draftId);
      expect(ids).not.toContain(mainId); // Should not contain itself
    });
  });

  describe("PostRevisionService", () => {
    // Seed revision-service subjects directly so setup does not create pre-edit backups.
    const seedPostState = async (
      input: Parameters<typeof PostService.updatePost>[1],
    ) => await PostRepo.updatePost(adminContext.db, input.id, input.data);
    const seedPostTags = async (data: { postId: number; tagIds: number[] }) =>
      await PostRepo.updatePost(adminContext.db, data.postId, {}, undefined, {
        tagIds: data.tagIds,
      });
    it("creates an auto revision from the current post snapshot", async () => {
      const tag = unwrap(
        await TagService.createTag(adminContext, { name: "revision-tag" }),
      );
      const { id } = await PostService.createEmptyPost(adminContext);

      await seedPostState({
        id,
        data: {
          title: "Versioned Post",
          summary: "Snapshot summary",
          slug: "versioned-post",
          readTimeInMinutes: 3,
          contentJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Hello revision history" }],
              },
            ],
          },
        },
      });
      await seedPostTags({
        postId: id,
        tagIds: [tag.id],
      });

      const revision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: id,
        }),
      );

      expect(revision.created).toBe(true);
      expect(revision.revision?.reason).toBe("auto");
      expect(revision.revision?.snapshotJson).toEqual({
        title: "Versioned Post",
        summary: "Snapshot summary",
        slug: "versioned-post",
        status: "draft",
        publishedAt: null,
        readTimeInMinutes: 3,
        contentJson: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Hello revision history" }],
            },
          ],
        },
        tagIds: [tag.id],
      });
    });

    it("lists revisions in reverse chronological order", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);

      await seedPostState({
        id,
        data: {
          title: "First Version",
          slug: "first-version",
        },
      });
      const firstRevision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: id,
          reason: "publish",
        }),
      );

      await seedPostState({
        id,
        data: {
          title: "Second Version",
          slug: "second-version",
        },
      });
      const secondRevision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: id,
          reason: "publish",
        }),
      );

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );

      expect(revisions).toHaveLength(2);
      expect(revisions[0]?.id).toBe(secondRevision.revision?.id);
      expect(revisions[0]?.title).toBe("Second Version");
      expect(revisions[1]?.id).toBe(firstRevision.revision?.id);
      expect(revisions[1]?.title).toBe("First Version");
    });

    it("restores a revision and creates a restore backup from the current state", async () => {
      const originalTag = unwrap(
        await TagService.createTag(adminContext, { name: "original-tag" }),
      );
      const updatedTag = unwrap(
        await TagService.createTag(adminContext, { name: "updated-tag" }),
      );
      const { id } = await PostService.createEmptyPost(adminContext);

      await seedPostState({
        id,
        data: {
          title: "Original Title",
          summary: "Original Summary",
          slug: "original-title",
          contentJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Original content" }],
              },
            ],
          },
        },
      });
      await seedPostTags({
        postId: id,
        tagIds: [originalTag.id],
      });

      const originalRevision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: id,
        }),
      );

      await seedPostState({
        id,
        data: {
          title: "Updated Title",
          summary: "Updated Summary",
          slug: "updated-title",
          contentJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Updated content" }],
              },
            ],
          },
        },
      });
      await seedPostTags({
        postId: id,
        tagIds: [updatedTag.id],
      });

      const restoreResult = unwrap(
        await PostRevisionService.restorePostRevision(adminContext, {
          postId: id,
          revisionId: originalRevision.revision!.id,
        }),
      );
      await waitForBackgroundTasks(adminContext.executionCtx);

      expect(restoreResult.restored).toBe(true);
      expect(restoreResult.post.title).toBe("Original Title");
      expect(restoreResult.post.summary).toBe("Original Summary");
      expect(restoreResult.post.slug).toBe("original-title");
      expect(restoreResult.post.tags.map((tag) => tag.id)).toEqual([
        originalTag.id,
      ]);
      expect(restoreResult.post.contentJson).toEqual({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Original content" }],
          },
        ],
      });

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );
      expect(revisions).toHaveLength(2);
      expect(revisions[0]?.reason).toBe("restore_backup");
      expect(revisions[0]?.restoredFromRevisionId).toBe(
        originalRevision.revision!.id,
      );
      expect(revisions[0]?.title).toBe("Updated Title");
      expect(revisions[1]?.id).toBe(originalRevision.revision!.id);
    });

    it("does not create a restore backup when the target revision matches the current post", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);

      await seedPostState({
        id,
        data: {
          title: "Stable Title",
          slug: "stable-title",
        },
      });

      const revision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: id,
        }),
      );

      const restoreResult = unwrap(
        await PostRevisionService.restorePostRevision(adminContext, {
          postId: id,
          revisionId: revision.revision!.id,
        }),
      );

      expect(restoreResult.restored).toBe(false);

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );
      expect(revisions).toHaveLength(1);
      expect(revisions[0]?.id).toBe(revision.revision?.id);
    });

    it("deletes multiple revisions for the current post only", async () => {
      const { id: firstPostId } =
        await PostService.createEmptyPost(adminContext);
      const { id: secondPostId } =
        await PostService.createEmptyPost(adminContext);

      await seedPostState({
        id: firstPostId,
        data: {
          title: "First post v1",
          slug: "first-post-v1",
        },
      });
      const firstRevision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: firstPostId,
          reason: "publish",
        }),
      );

      await seedPostState({
        id: firstPostId,
        data: {
          title: "First post v2",
          slug: "first-post-v2",
        },
      });
      const secondRevision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: firstPostId,
          reason: "publish",
        }),
      );

      await seedPostState({
        id: secondPostId,
        data: {
          title: "Second post v1",
          slug: "second-post-v1",
        },
      });
      const untouchedRevision = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: secondPostId,
          reason: "publish",
        }),
      );

      const result = unwrap(
        await PostRevisionService.deletePostRevisions(adminContext, {
          postId: firstPostId,
          revisionIds: [
            firstRevision.revision!.id,
            secondRevision.revision!.id,
            untouchedRevision.revision!.id,
          ],
        }),
      );

      expect(result.deletedCount).toBe(2);
      expect(result.deletedIds.sort((a, b) => a - b)).toEqual(
        [firstRevision.revision!.id, secondRevision.revision!.id].sort(
          (a, b) => a - b,
        ),
      );

      const firstPostRevisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: firstPostId,
        },
      );
      const secondPostRevisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: secondPostId,
        },
      );

      expect(firstPostRevisions).toHaveLength(0);
      expect(secondPostRevisions).toHaveLength(1);
      expect(secondPostRevisions[0]?.id).toBe(untouchedRevision.revision!.id);
    });

    it("creates a publish revision when starting the publish workflow", async () => {
      const tag = unwrap(
        await TagService.createTag(adminContext, { name: "publish-tag" }),
      );
      const { id } = await PostService.createEmptyPost(adminContext);
      const publishedAt = new Date("2026-03-14T10:00:00.000Z");

      await seedPostState({
        id,
        data: {
          title: "Published Revision",
          summary: "Before workflow",
          slug: "published-revision",
          status: "published",
          publishedAt,
          contentJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Published body" }],
              },
            ],
          },
        },
      });
      await seedPostTags({
        postId: id,
        tagIds: [tag.id],
      });

      await PostService.startPostProcessWorkflow(adminContext, {
        id,
        status: "published",
        clientToday: "2026-03-14",
      });

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );

      expect(revisions).toHaveLength(1);
      expect(revisions[0]?.reason).toBe("publish");

      const revision = await PostRevisionService.findPostRevisionById(
        adminContext,
        {
          postId: id,
          revisionId: revisions[0]!.id,
        },
      );
      expect(revision?.snapshotJson).toEqual({
        title: "Published Revision",
        summary: "Before workflow",
        slug: "published-revision",
        status: "published",
        publishedAt: publishedAt.toISOString(),
        readTimeInMinutes: 1,
        contentJson: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Published body" }],
            },
          ],
        },
        tagIds: [tag.id],
      });
    });

    it("returns an error when restoring a revision with an invalid snapshot", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);

      await seedPostState({
        id,
        data: {
          title: "Current Title",
          slug: "current-title",
        },
      });

      const [invalidRevision] = await adminContext.db
        .insert(PostRevisionsTable)
        .values({
          postId: id,
          reason: "auto",
          snapshotHash: "invalid-hash",
          snapshotJson: {
            title: "Broken Snapshot",
          } as never,
        })
        .returning();

      const result = await PostRevisionService.restorePostRevision(
        adminContext,
        {
          postId: id,
          revisionId: invalidRevision.id,
        },
      );

      expect(result.error?.reason).toBe("POST_REVISION_INVALID_SNAPSHOT");
    });
  });

  describe("PostProcessWorkflow", () => {
    const step: WorkflowStep = {
      do: (async (
        _name: string,
        configOrCallback: unknown,
        maybeCallback?: unknown,
      ) => {
        const callback =
          typeof configOrCallback === "function"
            ? configOrCallback
            : maybeCallback;
        return await (callback as () => Promise<unknown>)();
      }) as WorkflowStep["do"],
      sleep: (async () => undefined) as unknown as WorkflowStep["sleep"],
      sleepUntil: (async () =>
        undefined) as unknown as WorkflowStep["sleepUntil"],
      waitForEvent: (async () =>
        undefined) as unknown as WorkflowStep["waitForEvent"],
    };

    beforeEach(async () => {
      vi.restoreAllMocks();
      adminContext = createAdminTestContext({
        executionCtx: createMockExecutionCtx(),
      });
      await seedUser(adminContext.db, adminContext.session.user);
    });

    it("does not derive a missing public snapshot from legacy editable content", async () => {
      const { id } = await PostService.createEmptyPost(adminContext);
      unwrap(
        await PostService.updatePost(adminContext, {
          id,
          data: {
            title: "Workflow Snapshot",
            slug: "workflow-snapshot",
            status: "published",
            summary: "already summarized",
            publishedAt: new Date(),
            contentJson: {
              type: "doc",
              content: [
                {
                  type: "codeBlock",
                  attrs: { language: "ts" },
                  content: [{ type: "text", text: "const answer = 42;" }],
                },
              ],
            },
          },
        }),
      );

      const post = await adminContext.db.query.PostsTable.findFirst({
        where: eq(PostsTable.id, id),
        with: {
          postTags: {
            with: {
              tag: true,
            },
          },
        },
      });
      expect(post).not.toBeNull();
      const updatedAtBeforeRun = post!.updatedAt;
      // This fixture represents a pre-generation published row and event.
      await adminContext.db
        .update(PostsTable)
        .set({
          publicationGeneration: 0,
          publicContentJson: null,
          updatedAt: updatedAtBeforeRun,
        })
        .where(eq(PostsTable.id, id));

      await CacheService.set(
        { env: adminContext.env },
        POSTS_CACHE_KEYS.syncHash(id),
        await calculatePostHash({
          title: post!.title,
          contentJson: post!.contentJson,
          summary: post!.summary,
          tagIds: post!.postTags.map((pt) => pt.tag.id),
          slug: post!.slug,
          publishedAt: post!.publishedAt,
          readTimeInMinutes: post!.readTimeInMinutes,
        }),
      );

      const workflow = Object.assign(
        Object.create(PostProcessWorkflow.prototype),
        {
          env: adminContext.env,
          ctx: createMockExecutionCtx(),
        },
      ) as PostProcessWorkflow;

      await workflow.run(
        {
          payload: { postId: id, isPublished: true, isFuturePost: false },
        } as WorkflowEvent<{
          postId: number;
          isPublished: boolean;
          isFuturePost?: boolean;
        }>,
        step,
      );

      const updatedPost = await adminContext.db.query.PostsTable.findFirst({
        where: eq(PostsTable.id, id),
      });

      expect(updatedPost?.publicContentJson).toBeNull();
      expect(updatedPost?.contentJson).toEqual(post!.contentJson);
      expect(updatedPost?.updatedAt?.getTime()).toBe(
        updatedAtBeforeRun.getTime(),
      );
    });

    it("shows the first Published Post after rotating an empty public list", async () => {
      const requestPath = "/?limit=10";
      const emptyResponse = await testRequest(
        postsListRoute,
        requestPath,
        {},
        adminContext.env,
      );
      const emptyList = PostListResponseSchema.parse(
        await emptyResponse.json(),
      );
      expect(emptyList.items).toEqual([]);
      await drainTestExecutionContexts();
      expect(await CacheService.getVersion(adminContext, "posts:list")).toBe(
        "v0",
      );

      const { id } = await PostService.createEmptyPost(adminContext);
      unwrap(
        await PostService.updatePost(adminContext, {
          id,
          data: {
            title: "First Published Post",
            slug: "first-published-post",
            status: "published",
            summary: "Ready for the public list",
            publishedAt: new Date(),
            contentJson: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "First post body" }],
                },
              ],
            },
          },
        }),
      );

      // Publishing bumps the public cache version pointer synchronously and
      // schedules the workflow; the workflow binding is mocked here, so run the
      // workflow steps directly to build the public content before the fetch.
      await PostService.startPostProcessWorkflow(adminContext, {
        id,
        status: "published",
        clientToday: new Date().toISOString().slice(0, 10),
      });

      const workflow = Object.assign(
        Object.create(PostProcessWorkflow.prototype),
        {
          env: adminContext.env,
          ctx: createMockExecutionCtx(),
        },
      ) as PostProcessWorkflow;

      await workflow.run(
        {
          payload: { postId: id, isPublished: true, isFuturePost: false },
        } as WorkflowEvent<{
          postId: number;
          isPublished: boolean;
          isFuturePost?: boolean;
        }>,
        step,
      );

      const refreshedResponse = await testRequest(
        postsListRoute,
        requestPath,
        {},
        adminContext.env,
      );
      const refreshedList = PostListResponseSchema.parse(
        await refreshedResponse.json(),
      );
      expect(refreshedList.items.map((post) => post.slug)).toContain(
        "first-published-post",
      );
    });
  });

  describe("PostAutoSnapshotWorkflow", () => {
    const stepDo: WorkflowStep["do"] = (async (
      _name: string,
      configOrCallback: unknown,
      maybeCallback?: unknown,
    ) => {
      const callback =
        typeof configOrCallback === "function"
          ? configOrCallback
          : maybeCallback;
      return await (callback as () => Promise<unknown>)();
    }) as WorkflowStep["do"];

    const noopStep: WorkflowStep = {
      do: stepDo,
      sleep: (async () => undefined) as WorkflowStep["sleep"],
      sleepUntil: (async () =>
        undefined) as unknown as WorkflowStep["sleepUntil"],
      waitForEvent: (async () =>
        undefined) as unknown as WorkflowStep["waitForEvent"],
    };

    function toMsDurationLabel(duration: string): Duration {
      const normalized = duration
        .replace(" seconds", "s")
        .replace(" second", "s")
        .replace(" minutes", "m")
        .replace(" minute", "m");
      return normalized as Duration;
    }

    function createTimerStep(
      onSleep?: (sleepCalls: number) => Promise<void> | void,
    ): WorkflowStep {
      let sleepCalls = 0;

      return {
        do: stepDo,
        sleep: (async (_name: string, duration: number | string) => {
          const durationMs =
            typeof duration === "number"
              ? duration
              : ms(toMsDurationLabel(duration));

          vi.advanceTimersByTime(durationMs);
          sleepCalls += 1;
          await onSleep?.(sleepCalls);
        }) as WorkflowStep["sleep"],
        sleepUntil: noopStep.sleepUntil,
        waitForEvent: noopStep.waitForEvent,
      };
    }

    const createWorkflow = () =>
      Object.assign(Object.create(PostAutoSnapshotWorkflow.prototype), {
        env: adminContext.env,
      }) as PostAutoSnapshotWorkflow;

    beforeEach(async () => {
      vi.restoreAllMocks();
      adminContext = createAdminTestContext({
        executionCtx: createMockExecutionCtx(),
      });
      await seedUser(adminContext.db, adminContext.session.user);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("enqueues an auto snapshot when a post is updated", async () => {
      vi.mocked(adminContext.env.QUEUE.send).mockClear();
      const { id } = await PostService.createEmptyPost(adminContext);

      await updatePost({
        id,
        data: {
          title: "Queued Update",
          slug: "queued-update",
        },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      expect(adminContext.env.QUEUE.send).toHaveBeenCalledWith({
        type: "POST_AUTO_SNAPSHOT",
        data: {
          postId: id,
          quietWindowSeconds: 30,
        },
      });
    });

    it("throttles duplicate auto snapshot queue messages for the same post", async () => {
      vi.mocked(adminContext.env.QUEUE.send).mockClear();
      const { id } = await PostService.createEmptyPost(adminContext);

      await updatePost({
        id,
        data: {
          title: "Throttle Once",
          slug: "throttle-once",
        },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      await updatePost({
        id,
        data: {
          title: "Throttle Twice",
          slug: "throttle-twice",
        },
      });
      await waitForBackgroundTasks(adminContext.executionCtx);

      expect(adminContext.env.QUEUE.send).toHaveBeenCalledTimes(1);
    });

    it("enqueues an auto snapshot when post tags change", async () => {
      vi.mocked(adminContext.env.QUEUE.send).mockClear();
      const tag = unwrap(
        await TagService.createTag(adminContext, { name: "queue-tag" }),
      );
      const { id } = await PostService.createEmptyPost(adminContext);

      await TagService.setPostTags(adminContext, {
        postId: id,
        tagIds: [tag.id],
      });

      expect(adminContext.env.QUEUE.send).toHaveBeenCalledWith({
        type: "POST_AUTO_SNAPSHOT",
        data: {
          postId: id,
          quietWindowSeconds: 30,
        },
      });
    });

    it("creates an auto revision after the quiet window", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-14T10:00:00.000Z"));

      const tag = unwrap(
        await TagService.createTag(adminContext, { name: "auto-workflow-tag" }),
      );
      const { id } = await PostService.createEmptyPost(adminContext);

      await updatePost({
        id,
        data: {
          title: "Workflow Auto Revision",
          slug: "workflow-auto-revision",
          contentJson: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "Snapshot after quiet window" },
                ],
              },
            ],
          },
        },
      });
      await TagService.setPostTags(adminContext, {
        postId: id,
        tagIds: [tag.id],
      });

      await createWorkflow().run(
        {
          payload: { postId: id, quietWindowSeconds: 5 },
        } as WorkflowEvent<{ postId: number; quietWindowSeconds?: number }>,
        createTimerStep(),
      );

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );
      expect(revisions).toHaveLength(2);
      expect(revisions[0]?.reason).toBe("auto");
      expect(revisions[0]?.title).toBe("Workflow Auto Revision");
      expect(revisions[1]?.title).toBe("");
      expect(
        revisions[0]!.createdAt.getTime() - revisions[1]!.createdAt.getTime(),
      ).toBeGreaterThanOrEqual(ms("2m"));
    });

    it("waits for the latest edit before creating an auto revision", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-14T10:00:00.000Z"));

      const { id } = await PostService.createEmptyPost(adminContext);

      await updatePost({
        id,
        data: {
          title: "Quiet Window Reset",
          slug: "quiet-window-reset",
        },
      });

      let sleepCalls = 0;
      const quietStep = createTimerStep(async (calls) => {
        sleepCalls = calls;
        if (sleepCalls === 1) {
          await updatePost({
            id,
            data: {
              title: "Quiet Window Reset Again",
            },
          });
        }
      });

      await createWorkflow().run(
        {
          payload: { postId: id, quietWindowSeconds: 5 },
        } as WorkflowEvent<{ postId: number; quietWindowSeconds?: number }>,
        quietStep,
      );

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );
      expect(revisions).toHaveLength(2);
      expect(revisions[0]?.title).toBe("Quiet Window Reset Again");
      expect(revisions[1]?.title).toBe("");
      expect(
        revisions[0]!.createdAt.getTime() - revisions[1]!.createdAt.getTime(),
      ).toBeGreaterThanOrEqual(ms("2m"));
      expect(sleepCalls).toBeGreaterThan(1);
    });

    it("skips creating a duplicate auto revision when nothing changed", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-14T10:00:00.000Z"));

      const { id } = await PostService.createEmptyPost(adminContext);

      await updatePost({
        id,
        data: {
          title: "No Change Auto Revision",
          slug: "no-change-auto-revision",
        },
      });

      // The synchronous pre-edit backup must age out before a trailing snapshot.
      vi.advanceTimersByTime(ms("2m"));
      const initial = unwrap(
        await PostRevisionService.createPostRevision(adminContext, {
          postId: id,
          reason: "auto",
        }),
      );
      expect(initial.created).toBe(true);

      await createWorkflow().run(
        {
          payload: { postId: id, quietWindowSeconds: 5 },
        } as WorkflowEvent<{ postId: number; quietWindowSeconds?: number }>,
        createTimerStep(),
      );

      const revisions = await PostRevisionService.listPostRevisions(
        adminContext,
        {
          postId: id,
        },
      );
      expect(revisions).toHaveLength(2);
      expect(revisions[0]?.id).toBe(initial.revision?.id);
    }, 15000);
  });
});

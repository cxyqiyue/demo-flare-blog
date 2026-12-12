import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as CategoryRepo from "@/features/categories/data/categories.data";
import * as MomentRepo from "@/features/moments/data/moments.data";
import * as TagRepo from "@/features/tags/data/tags.data";
import {
  CategoriesTable,
  PostCategoriesTable,
  PostRevisionsTable,
  PostsTable,
  PostTagsTable,
  TagsTable,
  user,
} from "@/lib/db/schema";
import { PublicPostTagsTable } from "@/lib/db/schema/posts.table";
import { createNodeD1 } from "../../../tests/node-d1";
import * as RevisionRepo from "./data/post-revisions.data";
import * as PostRepo from "./data/posts.data";
import { PostItemSchema } from "./schema/posts.schema";
import { toRevisionSnapshot } from "./services/post-revisions.service";
import { generateSummaryByPostId } from "./services/posts.service";

const ai = vi.hoisted(() => ({ summarizeText: vi.fn() }));
vi.mock("@/features/ai/ai.service", () => ai);

let storage: ReturnType<typeof createNodeD1>;
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
type Post = NonNullable<Awaited<ReturnType<typeof PostRepo.findPostById>>>;
const expected = (
  post: Pick<Post, "authorId" | "publicationGeneration" | "saveToken">,
) => ({
  authorId: post.authorId,
  generation: post.publicationGeneration,
  saveToken: post.saveToken,
});
async function load(id: number) {
  return (await PostRepo.findPostById(storage.db, id))!;
}
async function fixture(slug = "publication-a") {
  const [category] = await storage.db
    .insert(CategoriesTable)
    .values({ name: `Category ${slug}` })
    .returning();
  const [tag] = await storage.db
    .insert(TagsTable)
    .values({ name: `tag-${slug}` })
    .returning();
  const draft = await PostRepo.insertPost(storage.db, {
    title: `Title ${slug}`,
    slug,
    summary: "Summary A",
    contentJson: body("Body A"),
    authorId: "owner",
    publishedAt: new Date("2020-01-01"),
    readTimeInMinutes: 3,
  });
  const published = await PostRepo.updatePost(
    storage.db,
    draft.id,
    { status: "published" },
    expected(await load(draft.id)),
    { tagIds: [tag.id], categoryId: category.id },
  );
  return { post: published!, category, tag };
}
async function state() {
  return {
    posts: await storage.db.select().from(PostsTable),
    tags: await storage.db.select().from(TagsTable),
    postTags: await storage.db.select().from(PostTagsTable),
    categories: await storage.db.select().from(PostCategoriesTable),
    publicTags: await storage.db.select().from(PublicPostTagsTable),
    revisions: await storage.db.select().from(PostRevisionsTable),
    references: await storage.db.all(
      sql`SELECT * FROM media_references ORDER BY source_type, source_id, provider, key`,
    ),
    markers: await storage.db.all(
      sql`SELECT * FROM media_reference_sources ORDER BY source_type, source_id`,
    ),
  };
}
beforeEach(async () => {
  storage = createNodeD1();
  await storage.db.insert(user).values([
    { id: "owner", name: "Owner", email: "owner@example.com" },
    { id: "other", name: "Other", email: "other@example.com" },
  ]);
});
afterEach(() => storage.close());

describe("content snapshots and CAS on real Node SQLite / D1 adapter", () => {
  it("returns related-post rows that satisfy the public item contract without secrets", async () => {
    const { post } = await fixture("related-contract");
    const rows = await PostRepo.getPublicPostsByIds(storage.db, [post.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: post.id, passwordHint: null });
    expect(PostItemSchema.array().safeParse(rows).success).toBe(true);
    expect(rows[0]).not.toHaveProperty("passwordHash");
    expect(rows[0]).not.toHaveProperty("passwordCipher");
    expect(rows[0]).not.toHaveProperty("saveToken");
  });

  it("keeps metadata, body, slug, taxonomy and cover A across every public projection after saving draft B", async () => {
    const f = await fixture();
    const [tagB] = await storage.db
      .insert(TagsTable)
      .values({ name: "tag-B" })
      .returning();
    const changed = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      {
        title: "Draft B",
        summary: "Summary B",
        slug: "draft-b",
        contentJson: body("Body B"),
        readTimeInMinutes: 99,
        publishedAt: new Date("2099-01-01"),
      },
      expected(f.post),
      { tagIds: [tagB.id], categoryId: null },
    );
    expect(changed?.saveToken).not.toBe(f.post.saveToken);
    expect(changed?.publicationGeneration).toBe(f.post.publicationGeneration);
    expect(changed?.publicContentJson).toEqual(body("Body A"));
    const detail = await PostRepo.findPostBySlug(storage.db, f.post.slug, {
      publicOnly: true,
    });
    expect(detail).toMatchObject({
      title: f.post.title,
      slug: f.post.slug,
      summary: "Summary A",
      readTimeInMinutes: 3,
      category: { name: f.category.name },
    });
    expect(detail?.tags.map((tag) => tag.name)).toEqual([f.tag.name]);
    expect(
      await PostRepo.findPostBySlug(storage.db, "draft-b", {
        publicOnly: true,
      }),
    ).toBeNull();
    const lists = await Promise.all([
      PostRepo.getPosts(storage.db, { publicOnly: true }),
      PostRepo.getPostsCursor(storage.db, {
        publicOnly: true,
        tagName: f.tag.name,
        categoryName: f.category.name,
      }).then((result) => result.items),
      PostRepo.getPublicPostsPage(storage.db).then((result) => result.items),
      PostRepo.getPublicPostsByIds(storage.db, [f.post.id]),
      PostRepo.findPostsBySlugs(storage.db, [f.post.slug]),
    ]);
    for (const list of lists)
      expect(list).toMatchObject([
        { title: f.post.title, summary: "Summary A", slug: f.post.slug },
      ]);
    expect(
      await PostRepo.getPostsCount(storage.db, {
        publicOnly: true,
        search: "Draft B",
      }),
    ).toBe(0);
    expect(
      await PostRepo.getPostsCount(storage.db, {
        publicOnly: true,
        search: f.post.title,
      }),
    ).toBe(1);
    const republished = await PostRepo.beginPublication(storage.db, changed!);
    expect(republished?.publicSnapshotJson?.title).toBe("Draft B");
    expect(republished?.publicContentJson).toEqual(body("Body B"));
    expect(republished?.saveToken).not.toBe(changed?.saveToken);
  });

  it.each([
    "token",
    "owner",
    "generation",
  ] as const)("rejects stale %s before every content, taxonomy, revision and media side effect", async (kind) => {
    const f = await fixture();
    await storage.db
      .update(PostsTable)
      .set(
        kind === "token"
          ? { saveToken: "racing-token" }
          : kind === "owner"
            ? { authorId: "other" }
            : { publicationGeneration: f.post.publicationGeneration + 1 },
      )
      .where(eq(PostsTable.id, f.post.id));
    const before = await state();
    expect(
      await PostRepo.updatePost(
        storage.db,
        f.post.id,
        { title: "Rejected" },
        expected(f.post),
        { tagNames: ["must-not-be-created"] },
        {
          revision: {
            postId: f.post.id,
            reason: "auto",
            snapshotJson: toRevisionSnapshot(f.post),
            snapshotHash: "rejected",
          },
        },
      ),
    ).toBeNull();
    expect(await state()).toEqual(before);
  });

  it("commits revision backup and managed body references in the same source guard", async () => {
    const f = await fixture();
    const content = {
      type: "doc",
      content: [{ type: "image", attrs: { src: "/images/new-image.png" } }],
    };
    const saved = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { contentJson: content, title: "Draft B" },
      expected(f.post),
      {},
      {
        revision: {
          postId: f.post.id,
          reason: "auto",
          snapshotJson: toRevisionSnapshot(f.post),
          snapshotHash: "backup-A",
        },
      },
    );
    expect(saved?.title).toBe("Draft B");
    expect(await storage.db.select().from(PostRevisionsTable)).toHaveLength(1);
    expect(
      await storage.db.all(
        sql`SELECT * FROM media_reference_sources WHERE source_type = 'post'`,
      ),
    ).toHaveLength(1);
  });

  it("freezes public taxonomy across global rename/delete while rotating affected editorial tokens", async () => {
    const f = await fixture();
    await TagRepo.updateTag(storage.db, f.tag.id, { name: "renamed-tag" });
    const renamed = await load(f.post.id);
    expect(renamed.saveToken).not.toBe(f.post.saveToken);
    await CategoryRepo.updateCategory(
      storage.db,
      f.category.id,
      "renamed-category",
    );
    expect((await load(f.post.id)).saveToken).not.toBe(renamed.saveToken);
    await TagRepo.deleteTag(storage.db, f.tag.id);
    await CategoryRepo.deleteCategory(storage.db, f.category.id);
    expect(
      await TagRepo.getAllTagsWithCount(storage.db, { publicOnly: true }),
    ).toMatchObject([{ name: f.tag.name, postCount: 1 }]);
    expect(await CategoryRepo.getPublicCategories(storage.db)).toMatchObject([
      { name: f.category.name, postCount: 1 },
    ]);
    expect(
      (
        await PostRepo.getPostsCursor(storage.db, {
          publicOnly: true,
          tagName: f.tag.name,
          categoryName: f.category.name,
        })
      ).items,
    ).toHaveLength(1);
  });

  it("uses current visibility, ownership and status with frozen public metadata", async () => {
    const f = await fixture();
    const changed = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { title: "Hidden draft", visibility: "private", authorId: "other" },
      expected(f.post),
    );
    expect(await PostRepo.getPublicPostsPage(storage.db)).toMatchObject({
      items: [],
      total: 0,
    });
    expect(
      await PostRepo.findPostGateBySlug(storage.db, f.post.slug),
    ).toMatchObject({
      title: f.post.title,
      visibility: "private",
      authorId: "other",
    });
    const unpublished = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { status: "draft" },
      expected(changed!),
    );
    expect(unpublished?.saveToken).not.toBe(changed?.saveToken);
    expect(
      await PostRepo.findPostGateBySlug(storage.db, f.post.slug),
    ).toBeNull();
  });

  it("publishes a batch with frozen snapshots and refuses a stale member without partial writes", async () => {
    const a = await fixture("one");
    const b = await fixture("two");
    const drafts = [];
    for (const post of [a.post, b.post])
      drafts.push(
        await PostRepo.updatePost(
          storage.db,
          post.id,
          { status: "draft", title: `Draft ${post.slug}` },
          expected(post),
        ),
      );
    const rows = drafts as Post[];
    await storage.db
      .update(PostsTable)
      .set({ saveToken: "race" })
      .where(eq(PostsTable.id, b.post.id));
    const before = await state();
    expect(
      await PostRepo.batchUpdatePostsStatus(
        storage.db,
        rows.map((row) => row.id),
        "published",
        undefined,
        { expectedPosts: rows },
      ),
    ).toEqual([]);
    expect(await state()).toEqual(before);
    const current = await Promise.all(rows.map((row) => load(row.id)));
    const result = await PostRepo.batchUpdatePostsStatus(
      storage.db,
      current.map((row) => row.id),
      "published",
      undefined,
      { expectedPosts: current },
    );
    expect(result).toHaveLength(2);
    for (const row of current) {
      const saved = await load(row.id);
      expect(saved.publicSnapshotJson?.title).toBe(row.title);
      expect(saved.saveToken).not.toBe(row.saveToken);
    }
  });

  it("does not rotate tokens for pin, render cache, or ordering-only touches", async () => {
    const f = await fixture();
    const pinned = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { pinnedAt: new Date() },
      expected(f.post),
    );
    expect(pinned?.saveToken).toBe(f.post.saveToken);
    const rendered = await PostRepo.updatePublicContentSnapshot(
      storage.db,
      f.post.id,
      body("Body A"),
      "test-render",
      { generation: f.post.publicationGeneration },
    );
    expect(rendered?.saveToken).toBe(f.post.saveToken);
    expect(rendered?.publicSnapshotJson?.contentJson).toEqual(
      rendered?.publicContentJson,
    );
  });

  it("keeps generated publication metadata out of a metadata-only draft and preserves its token", async () => {
    const f = await fixture();
    const changed = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { title: "Draft B", slug: "draft-b" },
      expected(f.post),
    );
    const completed = await PostRepo.updatePublicationSummary(
      storage.db,
      f.post.id,
      f.post.publicationGeneration,
      "Summary A",
      "Generated public summary A",
      f.post.publicContentJson,
    );
    expect(completed).toMatchObject({
      title: "Draft B",
      slug: "draft-b",
      summary: "Summary A",
      saveToken: changed!.saveToken,
    });
    expect(completed?.publicSnapshotJson?.summary).toBe(
      "Generated public summary A",
    );
    expect(
      await PostRepo.findPostBySlug(storage.db, f.post.slug, {
        publicOnly: true,
      }),
    ).toMatchObject({
      title: f.post.title,
      summary: "Generated public summary A",
    });
    const republished = await PostRepo.beginPublication(storage.db, completed!);
    expect(
      await PostRepo.updatePublicationSummary(
        storage.db,
        f.post.id,
        f.post.publicationGeneration,
        "Summary A",
        "Stale summary",
        f.post.publicContentJson,
      ),
    ).toBeNull();
    expect((await load(f.post.id)).saveToken).toBe(republished?.saveToken);
  });

  it("rejects a same-generation render based on an obsolete public body without side effects", async () => {
    const f = await fixture();
    const rendered = await PostRepo.updatePublicContentSnapshot(
      storage.db,
      f.post.id,
      body("Rendered A"),
      "new-render",
      {
        generation: f.post.publicationGeneration,
        sourceContent: f.post.publicContentJson,
      },
    );
    expect(rendered?.saveToken).toBe(f.post.saveToken);
    const before = await state();
    expect(
      await PostRepo.updatePublicContentSnapshot(
        storage.db,
        f.post.id,
        body("Obsolete render A"),
        "old-render",
        {
          generation: f.post.publicationGeneration,
          sourceContent: f.post.publicContentJson,
        },
      ),
    ).toBeNull();
    expect(await state()).toEqual(before);
  });

  it("keeps a concurrent summary when an older same-generation render reaches its batch", async () => {
    const f = await fixture();
    const original = storage.binding.batch.bind(storage.binding);
    let committedState: Awaited<ReturnType<typeof state>> | undefined;
    vi.spyOn(storage.binding, "batch").mockImplementationOnce(
      async (statements) => {
        const summary = await PostRepo.updatePublicationSummary(
          storage.db,
          f.post.id,
          f.post.publicationGeneration,
          "Summary A",
          "Concurrent public summary",
          f.post.publicContentJson,
        );
        expect(summary?.publicSnapshotJson?.summary).toBe(
          "Concurrent public summary",
        );
        committedState = await state();
        return original(statements);
      },
    );
    expect(
      await PostRepo.updatePublicContentSnapshot(
        storage.db,
        f.post.id,
        body("Stale rendered body"),
        "stale-render",
        {
          generation: f.post.publicationGeneration,
          sourceContent: f.post.publicContentJson,
        },
      ),
    ).toBeNull();
    expect(committedState).toBeDefined();
    expect(await state()).toEqual(committedState);
    expect((await load(f.post.id)).saveToken).toBe(f.post.saveToken);
  });

  it("returns the completed public summary for workflow cache invalidation while preserving the draft", async () => {
    const f = await fixture();
    const saved = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      {
        summary: null,
        contentJson: body("Public source content. ".repeat(15)),
      },
      expected(f.post),
    );
    const published = (await PostRepo.beginPublication(
      storage.db,
      await load(saved!.id),
    ))!;
    const draft = (await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { title: "Draft B", slug: "draft-b", summary: "Private draft summary" },
      expected(published),
    ))!;
    ai.summarizeText.mockResolvedValueOnce({
      summary: "Generated public summary",
    });
    const result = await generateSummaryByPostId({
      context: {
        db: storage.db,
        env: {
          DOMAIN: "site.test",
          BETTER_AUTH_URL: "https://site.test",
        } as Env,
        executionCtx: { waitUntil: vi.fn() } as unknown as ExecutionContext,
      },
      postId: f.post.id,
      generation: published.publicationGeneration,
    });
    expect(result).toMatchObject({
      data: {
        title: published.title,
        slug: published.slug,
        summary: "Generated public summary",
        saveToken: draft.saveToken,
      },
    });
    expect(result.data).not.toHaveProperty("publicSnapshotJson");
    expect(await load(f.post.id)).toMatchObject({
      title: "Draft B",
      slug: "draft-b",
      summary: "Private draft summary",
      saveToken: draft.saveToken,
      publicSnapshotJson: { summary: "Generated public summary" },
    });
  });

  it.each([
    "summary-before",
    "summary-race",
    "render-before",
    "render-race",
  ] as const)("rejects deleted media for %s in the source batch without changing tokens or markers", async (kind) => {
    const f = await fixture();
    const url = "https://site.test/images/derived.png";
    const tombstone = () =>
      storage.binding
        .prepare(
          "INSERT INTO media_deletion_ledger(provider,key,object_key,url,state) VALUES('r2','derived.png','derived.png',?,'done')",
        )
        .bind(url)
        .run();
    let raced = false;
    if (kind.endsWith("before")) await tombstone();
    else {
      const original = storage.binding.batch.bind(storage.binding);
      vi.spyOn(storage.binding, "batch").mockImplementationOnce(
        async (statements) => {
          raced = true;
          await tombstone();
          return original(statements);
        },
      );
    }
    const before = await state();
    const result = kind.startsWith("summary")
      ? await PostRepo.updatePublicationSummary(
          storage.db,
          f.post.id,
          f.post.publicationGeneration,
          "Summary A",
          `![generated](${url})`,
          f.post.publicContentJson,
          { ownOrigins: ["https://site.test"] },
        )
      : await PostRepo.updatePublicContentSnapshot(
          storage.db,
          f.post.id,
          { type: "doc", content: [{ type: "image", attrs: { src: url } }] },
          "derived-render",
          {
            generation: f.post.publicationGeneration,
            sourceContent: f.post.publicContentJson,
            ownOrigins: ["https://site.test"],
          },
        );
    expect(result).toBeNull();
    expect(raced).toBe(kind.endsWith("race"));
    expect(await state()).toEqual(before);
  });

  it("guards moment references, content and deletion using both owner and token", async () => {
    const moment = await MomentRepo.insertMoment(storage.db, {
      authorUserId: "owner",
      content: body("First"),
      images: [],
    });
    const state = {
      authorUserId: moment.authorUserId,
      saveToken: moment.saveToken,
    };
    const saved = await MomentRepo.updateMoment(
      storage.db,
      moment.id,
      { content: body("Second"), images: ["/images/moment.png"] },
      state,
    );
    expect(saved?.saveToken).not.toBe(moment.saveToken);
    const before = await storage.db.all(
      sql`SELECT * FROM media_reference_sources WHERE source_type = 'moment'`,
    );
    expect(
      await MomentRepo.updateMoment(
        storage.db,
        moment.id,
        { content: body("Stale"), images: [] },
        state,
      ),
    ).toBeNull();
    expect(await MomentRepo.deleteMoment(storage.db, moment.id, state)).toBe(
      false,
    );
    expect(
      await storage.db.all(
        sql`SELECT * FROM media_reference_sources WHERE source_type = 'moment'`,
      ),
    ).toEqual(before);
    expect(
      await MomentRepo.deleteMoment(storage.db, moment.id, {
        authorUserId: saved!.authorUserId,
        saveToken: saved!.saveToken,
      }),
    ).toBe(true);
    expect(
      await storage.db.all(
        sql`SELECT * FROM media_reference_sources WHERE source_type = 'moment'`,
      ),
    ).toEqual([]);
  });

  it("reserves old live slugs and public suffixes after the draft moves", async () => {
    const f = await fixture("reserved-2");
    await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { slug: "moving-draft" },
      expected(f.post),
    );
    expect(await PostRepo.slugExists(storage.db, "reserved-2")).toBe(true);
    expect(await PostRepo.findSimilarSlugs(storage.db, "reserved")).toContain(
      "reserved-2",
    );
    await expect(
      PostRepo.insertPost(storage.db, {
        title: "Collision",
        slug: "reserved-2",
      }),
    ).rejects.toMatchObject({ cause: { message: "POST_SLUG_RESERVED" } });
  });

  it("guards history deletion atomically while keeping independent history maintenance out of editorial tokens", async () => {
    const f = await fixture();
    const revision = await RevisionRepo.insertPostRevision(
      storage.db,
      {
        postId: f.post.id,
        reason: "publish",
        snapshotJson: toRevisionSnapshot(f.post),
        snapshotHash: "history",
      },
      expected(f.post),
    );
    expect(revision).not.toBeNull();
    const changed = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { title: "New draft" },
      expected(f.post),
    );
    expect(
      await RevisionRepo.deletePostRevisions(
        storage.db,
        f.post.id,
        [revision!.id],
        expected(f.post),
      ),
    ).toBeNull();
    expect(
      await RevisionRepo.findPostRevisionById(
        storage.db,
        f.post.id,
        revision!.id,
      ),
    ).toBeDefined();
    expect(
      await RevisionRepo.deletePostRevisions(
        storage.db,
        f.post.id,
        [revision!.id],
        expected(changed!),
      ),
    ).toEqual([{ id: revision!.id }]);
    expect((await load(f.post.id)).saveToken).toBe(changed!.saveToken);
    expect(
      await RevisionRepo.deletePostRevisions(
        storage.db,
        f.post.id,
        [revision!.id],
        expected(changed!),
      ),
    ).toEqual([]);
  });

  it("rejects stale no-op restores and keeps publication A during a successful restore", async () => {
    const f = await fixture();
    const snapshot = toRevisionSnapshot(f.post);
    const saved = await PostRepo.updatePost(
      storage.db,
      f.post.id,
      { title: "B" },
      expected(f.post),
    );
    const result = await RevisionRepo.restorePostSnapshot(storage.db, {
      postId: f.post.id,
      snapshot,
      expected: expected(saved!),
      backupRevision: {
        reason: "restore_backup",
        snapshotJson: toRevisionSnapshot(saved!),
        snapshotHash: "before-restore",
      },
    });
    expect(result?.title).toBe(f.post.title);
    expect(result?.saveToken).not.toBe(saved?.saveToken);
    expect(result?.publicContentJson).toEqual(f.post.publicContentJson);
    expect(
      await RevisionRepo.restorePostSnapshot(storage.db, {
        postId: f.post.id,
        snapshot,
        expected: expected(saved!),
        backupRevision: {
          reason: "restore_backup",
          snapshotJson: snapshot,
          snapshotHash: "stale",
        },
      }),
    ).toBeNull();
  });
});

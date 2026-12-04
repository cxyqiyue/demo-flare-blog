import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { directMediaUrlKey } from "@/features/media/utils/post-media-access";
import { AboutArticleTable, MediaDeletionLedgerTable, PostsTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import { getAboutArticle, saveAboutArticle } from "./about.service";
import * as AboutRepo from "./data/about-article.data";
import { ABOUT_RENDER_VERSION } from "./render-version";

const renderers = vi.hoisted(() => ({ render: vi.fn(), highlight: vi.fn() }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("./utils/markdown", () => ({ renderMarkdownToHtml: renderers.render }));
vi.mock("./utils/highlight", () => ({
  highlightHtmlCodeBlocks: renderers.highlight,
}));
vi.mock("@/lib/invalidate", () => ({
  purgeCDNCache: vi.fn(async () => undefined),
}));

let storage: ReturnType<typeof createNodeD1>;
let background: Promise<unknown>[];
function context() {
  return {
    db: storage.db,
    env: {} as Env,
    executionCtx: {
      waitUntil: (task: Promise<unknown>) => background.push(task),
    } as unknown as ExecutionContext,
  };
}
async function drain() {
  await Promise.all(background.splice(0));
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  storage = createNodeD1();
  background = [];
  renderers.render
    .mockReset()
    .mockImplementation((markdown: string) => "<p>" + markdown + "</p>");
  renderers.highlight
    .mockReset()
    .mockImplementation(async (html: string) => html);
});
afterEach(async () => {
  await drain();
  storage.close();
});

const postStates = (["draft", "published"] as const).flatMap((status) =>
  (["public", "private", "password"] as const).flatMap((visibility) =>
    [false, true].map((hasAbout) => ({ status, visibility, hasAbout })),
  ),
);
describe("About public reads and saves are independent of Posts", () => {
  it.each(
    postStates,
  )("preserves $status/$visibility slug=about (existing About: $hasAbout)", async ({
    status,
    visibility,
    hasAbout,
  }) => {
    await storage.db.insert(PostsTable).values({
      title: "Unrelated current Post",
      slug: "about",
      status,
      visibility,
      contentJson: {
        type: "doc",
        content: [{ type: "text", text: "UNPUBLISHED_POST_BODY" }],
      },
      publicContentJson: {
        type: "doc",
        content: [{ type: "text", text: "PUBLISHED_POST_BODY" }],
      },
    });
    if (hasAbout) {
      await storage.db.insert(AboutArticleTable).values({
        title: "About only",
        markdown: "About content",
        renderedHtml: "<p>About content</p>",
        renderVersion: ABOUT_RENDER_VERSION,
      });
    }
    const beforePosts = await storage.db.select().from(PostsTable);
    const beforeAbout = await storage.db.select().from(AboutArticleTable);
    const results = await Promise.all([
      getAboutArticle(context()),
      getAboutArticle(context()),
    ]);
    await drain();
    expect(await storage.db.select().from(PostsTable)).toEqual(beforePosts);
    expect(await storage.db.select().from(AboutArticleTable)).toEqual(
      beforeAbout,
    );
    expect(JSON.stringify(results)).not.toContain("POST_BODY");
    expect(results).toEqual(
      hasAbout ? [beforeAbout[0], beforeAbout[0]] : [null, null],
    );
  });

  it.each([
    false,
    true,
  ])("saves only submitted About content when a legitimate about Post exists (existing About: %s)", async (hasAbout) => {
    await storage.db.insert(PostsTable).values({
      title: "Private draft",
      slug: "about",
      status: "draft",
      visibility: "private",
      contentJson: {
        type: "doc",
        content: [{ type: "text", text: "UNPUBLISHED_POST_BODY" }],
      },
    });
    if (hasAbout)
      await AboutRepo.insertAboutArticle(storage.db, {
        title: "Old",
        markdown: "Old",
      });
    const before = await storage.db.select().from(PostsTable);
    const result = await saveAboutArticle(context(), {
      title: "Submitted",
      markdown: "",
    });
    expect(result.error).toBeNull();
    expect((await AboutRepo.findAboutArticle(storage.db))?.markdown).toBe("");
    expect((await AboutRepo.findAboutArticle(storage.db))?.title).toBe(
      "Submitted",
    );
    expect(await storage.db.select().from(PostsTable)).toEqual(before);
  });
});

describe("About singleton saves", () => {
  it("atomically saves concurrent initial requests into one article", async () => {
    const submissions = Array.from({ length: 12 }, (_, index) => ({
      title: `Title ${index}`,
      markdown: `Content ${index}`,
    }));
    const results = await Promise.all(
      submissions.map((data) => saveAboutArticle(context(), data)),
    );
    const rows = await storage.db.select().from(AboutArticleTable);
    expect(rows).toHaveLength(1);
    for (const [index, result] of results.entries()) {
      expect(result.error).toBeNull();
      expect(result.data).toMatchObject({
        id: rows[0].id,
        ...submissions[index],
      });
    }
    expect(submissions).toContainEqual({
      title: rows[0].title,
      markdown: rows[0].markdown,
    });
  });

  it("preserves a legacy article id and creation time while clearing its cache", async () => {
    const createdAt = new Date("2025-01-01T00:00:00Z");
    await storage.db.insert(AboutArticleTable).values({
      id: 42,
      title: "Legacy",
      markdown: "Old source",
      renderedHtml: "<p>Old source</p>",
      renderVersion: ABOUT_RENDER_VERSION,
      createdAt,
    });
    const results = await Promise.all([
      saveAboutArticle(context(), { title: " First ", markdown: "New source" }),
      saveAboutArticle(context(), { title: "  ", markdown: "" }),
    ]);
    expect(results[0].data).toMatchObject({ id: 42, title: "First" });
    expect(results[1].data).toMatchObject({
      id: 42,
      title: "关于",
      markdown: "",
    });
    const rows = await storage.db.select().from(AboutArticleTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 42,
      createdAt,
      renderedHtml: null,
      renderVersion: null,
    });
  });

  it("does not restore a tombstoned media URL through the About editor", async () => {
    const original = await AboutRepo.insertAboutArticle(storage.db, {
      title: "About",
      markdown: "Safe content",
    });
    const deletedUrl = "https://cdn.example/deleted-media.png";
    await storage.db.insert(MediaDeletionLedgerTable).values({
      provider: "r2",
      key: "deleted-media.png",
      objectKey: "deleted-media.png",
      url: deletedUrl,
      urlKey: directMediaUrlKey(deletedUrl),
    });

    await expect(
      saveAboutArticle(context(), {
        title: "About",
        markdown: `![deleted](${deletedUrl})`,
      }),
    ).rejects.toThrow("MEDIA_DELETE_RESERVED");
    expect(await AboutRepo.findAboutArticle(storage.db)).toEqual(original);
  });

  it("rejects a second direct insert without changing the existing article", async () => {
    const original = await AboutRepo.insertAboutArticle(storage.db, {
      title: "Original",
      markdown: "Keep this",
    });
    await expect(
      AboutRepo.insertAboutArticle(storage.db, {
        title: "Duplicate",
        markdown: "Must fail",
      }),
    ).rejects.toThrow();
    expect(await storage.db.select().from(AboutArticleTable)).toEqual([
      original,
    ]);
  });
});

describe("About rendered-cache source comparison", () => {
  it.each([
    { saved: ["B"] },
    { saved: ["B", "C"] },
  ])("does not commit rendering A after newer saves $saved", async ({
    saved,
  }) => {
    await AboutRepo.insertAboutArticle(storage.db, {
      title: "Title",
      markdown: "A",
    });
    const started = deferred<void>();
    const finish = deferred<string>();
    renderers.highlight.mockImplementationOnce(async () => {
      started.resolve();
      return finish.promise;
    });
    const oldRead = getAboutArticle(context());
    await started.promise;
    for (const markdown of saved) {
      await saveAboutArticle(context(), { title: "Title", markdown });
    }
    finish.resolve("<p>A</p>");
    await oldRead;
    await drain();
    const latest = saved[saved.length - 1];
    expect(await AboutRepo.findAboutArticle(storage.db)).toMatchObject({
      markdown: latest,
      renderedHtml: null,
      renderVersion: null,
    });
    await getAboutArticle(context());
    await drain();
    expect(await AboutRepo.findAboutArticle(storage.db)).toMatchObject({
      markdown: latest,
      renderedHtml: "<p>" + latest + "</p>",
      renderVersion: ABOUT_RENDER_VERSION,
    });
  });

  it("rebuilds a stale render version when Markdown is unchanged", async () => {
    await storage.db.insert(AboutArticleTable).values({
      title: "Title",
      markdown: "Same source",
      renderedHtml: "old markup",
      renderVersion: "old-version",
    });
    await getAboutArticle(context());
    await drain();
    expect(await AboutRepo.findAboutArticle(storage.db)).toMatchObject({
      markdown: "Same source",
      renderedHtml: "<p>Same source</p>",
      renderVersion: ABOUT_RENDER_VERSION,
    });
  });
});

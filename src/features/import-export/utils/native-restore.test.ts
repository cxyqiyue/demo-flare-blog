import type { JSONContent } from "@tiptap/react";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { user } from "@/lib/db/schema";
import {
  cleanupIncompleteImports,
  readImportCheckpoint,
  resolveArchiveUser,
} from "../data/native-import.data";
import type { ArchivePost, NativeArchive } from "../native-archive.schema";
import { validateNativeArchive } from "../native-archive.schema";
import { createNativeExport } from "./native-export";
import { readNativeArchive, restoreNativePost } from "./native-import";
import { parseZip } from "./zip";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/media/service/link-access.service", () => ({
  resolveProxiedMedia: vi.fn(),
}));
let storage: ReturnType<typeof createNodeD1>;
let env: Env;
let objects: Map<string, Uint8Array>;
const at = "2020-01-02T03:04:05.000Z";
const body = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
function archive(): NativeArchive {
  const post: ArchivePost = {
    id: 17,
    title: "Independent",
    slug: "independent",
    summary: "Summary",
    status: "published",
    visibility: "public",
    authorEmail: "author@example.com",
    contentJson: body("EDIT_ONLY"),
    publicContentJson: body("PUBLIC_ONLY"),
    publicContentRenderVersion: "archived-render",
    passwordChannel: null,
    passwordHint: null,
    readTimeInMinutes: 7,
    publishedAt: at,
    pinnedAt: at,
    createdAt: at,
    updatedAt: at,
    tags: [{ name: "Tag", createdAt: at }],
    category: { name: "Edit category", createdAt: at },
    publicCategory: { name: "Public category", createdAt: at },
  };
  return {
    version: "2.0",
    origins: ["https://old.example"],
    posts: [post],
    media: [],
    comments: [
      {
        id: 103,
        postId: 17,
        rootId: 101,
        replyToCommentId: 102,
        content: body("third"),
        status: "published",
        aiReason: null,
        userEmail: null,
        createdAt: at,
        updatedAt: at,
      },
      {
        id: 101,
        postId: 17,
        rootId: null,
        replyToCommentId: null,
        content: body("root"),
        status: "published",
        aiReason: null,
        userEmail: "commenter@example.com",
        createdAt: at,
        updatedAt: at,
      },
      {
        id: 102,
        postId: 17,
        rootId: 101,
        replyToCommentId: 101,
        content: body("reply"),
        status: "pending",
        aiReason: "review",
        userEmail: "missing@example.com",
        createdAt: at,
        updatedAt: at,
      },
    ],
    pageViews: [
      { postId: 17, visitorHash: "real-event-a", createdAt: at },
      { postId: 17, visitorHash: "real-event-b", createdAt: at },
    ],
  };
}
beforeEach(async () => {
  storage = createNodeD1();
  objects = new Map();
  env = {
    DB: storage.binding,
    DOMAIN: "https://new.example",
    R2: {
      put: vi.fn(async (key: string, bytes: Uint8Array) => {
        objects.set(key, bytes);
      }),
      get: vi.fn(async (key: string) => {
        const bytes = objects.get(key);
        return bytes
          ? {
              size: bytes.length,
              body: new Blob([Uint8Array.from(bytes).buffer]).stream(),
            }
          : null;
      }),
      delete: vi.fn(async (key: string) => {
        objects.delete(key);
      }),
    },
  } as unknown as Env;
  for (const name of ["author", "commenter"])
    await storage.db.insert(user).values({
      id: name,
      name,
      email: `${name}@example.com`,
      emailVerified: true,
      role: "admin",
    });
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});
const rows = async (query: string) =>
  (await storage.binding.prepare(query).all<Record<string, unknown>>()).results;

describe("native v2 atomic restore", () => {
  it("keeps independent bodies/categories, actual events, original times and mapped comment trees; replay is idempotent", async () => {
    const source = validateNativeArchive(archive());
    await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-roundtrip",
      "17",
      "en",
    );
    await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-roundtrip",
      "17",
      "en",
    );
    const [post] = await rows("SELECT * FROM posts");
    expect(post).toMatchObject({
      status: "published",
      visibility: "public",
      author_id: "author",
      public_content_render_version: "archived-render",
      published_at: 1577934245,
      created_at: 1577934245,
      updated_at: 1577934245,
    });
    expect(post.content_json).toContain("EDIT_ONLY");
    expect(post.public_content_json).toContain("PUBLIC_ONLY");
    expect(post.public_content_json).not.toContain("EDIT_ONLY");
    const [category] = await rows(
      "SELECT c.name edit, p.name public FROM post_categories a JOIN categories c ON a.category_id=c.id JOIN categories p ON a.public_category_id=p.id",
    );
    expect(category).toEqual({
      edit: "Edit category",
      public: "Public category",
    });
    const comments = await rows("SELECT * FROM comments ORDER BY id");
    expect(comments).toHaveLength(3);
    expect(comments[0]).toMatchObject({
      user_id: "commenter",
      root_id: null,
      reply_to_comment_id: null,
    });
    expect(comments[1]).toMatchObject({
      root_id: comments[0].id,
      reply_to_comment_id: comments[0].id,
      user_id: null,
      status: "pending",
    });
    expect(comments[2]).toMatchObject({
      root_id: comments[0].id,
      reply_to_comment_id: comments[1].id,
    });
    expect(
      await rows("SELECT visitor_hash FROM page_views ORDER BY id"),
    ).toEqual([
      { visitor_hash: "real-event-a" },
      { visitor_hash: "real-event-b" },
    ]);
    expect(
      (await readImportCheckpoint(env, "task-roundtrip", "17"))?.phase,
    ).toBe("completed");
    const exported = await createNativeExport(env, {});
    const backup = readNativeArchive(parseZip(exported.bytes))!;
    expect(backup.posts[0]).toMatchObject({
      contentJson: source.posts[0].contentJson,
      publicContentJson: source.posts[0].publicContentJson,
      category: source.posts[0].category,
      publicCategory: source.posts[0].publicCategory,
    });
    expect(backup.pageViews).toHaveLength(2);
    expect(backup.comments).toHaveLength(3);
    expect(JSON.stringify(backup)).not.toMatch(
      /passwordHash|passwordCipher|emailVerified|"role"|"accounts"/,
    );
  });
  it("rolls back every relational write on a late SQLite failure and resumes the same reservation", async () => {
    const source = archive();
    await storage.binding.exec(
      "CREATE TRIGGER fail_restore BEFORE UPDATE OF status ON posts WHEN NEW.status='published' BEGIN SELECT RAISE(ABORT,'late import failure'); END",
    );
    await expect(
      restoreNativePost(
        env,
        {},
        source,
        source.posts[0],
        "task-failure",
        "17",
        "en",
      ),
    ).rejects.toThrow("late import failure");
    expect(await rows("SELECT status, visibility FROM posts")).toEqual([
      { status: "draft", visibility: "private" },
    ]);
    for (const table of [
      "comments",
      "page_views",
      "tags",
      "categories",
      "post_tags",
      "post_categories",
      "media",
      "post_media",
    ])
      expect(await rows(`SELECT * FROM ${table}`)).toEqual([]);
    expect((await readImportCheckpoint(env, "task-failure", "17"))?.phase).toBe(
      "reserved",
    );
    await storage.binding.exec("DROP TRIGGER fail_restore");
    await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-failure",
      "17",
      "en",
    );
    expect(await rows("SELECT status FROM posts")).toEqual([
      { status: "published" },
    ]);
    expect(await rows("SELECT * FROM comments")).toHaveLength(3);
  });
  it("packages and rewrites image, PDF link, HTML, Markdown and comment references, including direct media aliases", async () => {
    const source = archive();
    const urls = [
      "/images/image.png",
      "https://old.example/images/document.pdf",
      "/images/html.png",
      "/images/md.pdf",
      "/images/comment.png",
    ];
    source.posts[0].contentJson = {
      type: "doc",
      content: [
        { type: "image", attrs: { src: urls[0] } },
        {
          type: "text",
          text: "PDF",
          marks: [{ type: "link", attrs: { href: urls[1] } }],
        },
        {
          type: "htmlBlock",
          attrs: { html: `<img src='${urls[2]}'> [download](${urls[3]})` },
        },
      ],
    };
    source.comments[1].content = {
      type: "doc",
      content: [{ type: "image", attrs: { src: urls[4] } }],
    };
    const files: Record<string, Uint8Array> = {};
    for (const [index, url] of urls.entries()) {
      const key = url.split("/images/")[1];
      const bytes = new Uint8Array([index, 2, 3]);
      source.media.push({
        id: `m${index}`,
        provider: "r2",
        key,
        path: `media/m${index}.bin`,
        fileName: key,
        mimeType: key.endsWith("pdf") ? "application/pdf" : "image/png",
        sizeInBytes: bytes.length,
        createdAt: at,
      });
      files[`media/m${index}.bin`] = bytes;
    }
    vi.mocked(env.R2.put).mockRejectedValueOnce(new Error("R2 transient"));
    await expect(
      restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-media",
        "17",
        "en",
      ),
    ).rejects.toThrow("R2 transient");
    await restoreNativePost(
      env,
      files,
      source,
      source.posts[0],
      "task-media",
      "17",
      "en",
    );
    const [post] = await rows("SELECT content_json FROM posts");
    expect(post.content_json).toContain("/images/restored/task-media/");
    expect(post.content_json).not.toContain("old.example");
    expect(await rows("SELECT * FROM media")).toHaveLength(5);
    expect(await rows("SELECT * FROM post_media")).toHaveLength(5);
    const exported = readNativeArchive(
      parseZip((await createNativeExport(env, {})).bytes),
    )!;
    expect(exported.media).toHaveLength(5);
    expect(objects.size).toBe(5);
  });
  it("uses only one existing verified user and makes unresolved authors private with no imported account", async () => {
    await storage.db.insert(user).values({
      id: "unverified",
      name: "x",
      email: "unverified@example.com",
      emailVerified: false,
    });
    await storage.db.insert(user).values({
      id: "duplicate",
      name: "x",
      email: "AUTHOR@example.com",
      emailVerified: true,
    });
    expect(await resolveArchiveUser(env, "author@example.com")).toBeNull();
    expect(await resolveArchiveUser(env, "unverified@example.com")).toBeNull();
    const source = archive();
    const result = await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-unmapped",
      "17",
      "en",
    );
    expect(result.warnings.join(" ")).toContain("verified");
    expect(await rows("SELECT author_id, visibility FROM posts")).toEqual([
      { author_id: null, visibility: "private" },
    ]);
    expect(await rows("SELECT * FROM user")).toHaveLength(4);
  });
  it("restores thousands of linked comments and real events in bounded statements with actual generated IDs", async () => {
    const source = archive();
    source.comments = Array.from({ length: 2101 }, (_, index) => ({
      id: index + 1,
      postId: 17,
      rootId: index ? 1 : null,
      replyToCommentId: index ? index : null,
      content: body(`comment ${index}`),
      status: "published" as const,
      aiReason: null,
      userEmail: "commenter@example.com",
      createdAt: at,
      updatedAt: at,
    })).reverse();
    source.pageViews = Array.from({ length: 1101 }, (_, index) => ({
      postId: 17,
      visitorHash: `actual-${index}`,
      createdAt: at,
    }));
    const batches = vi.spyOn(storage.binding, "batch");
    const prepare = storage.binding.prepare.bind(storage.binding);
    let maxBindings = 0;
    vi.spyOn(storage.binding, "prepare").mockImplementation((query: string) => {
      const statement = prepare(query);
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        maxBindings = Math.max(maxBindings, values.length);
        return bind(...values);
      };
      return statement;
    });
    validateNativeArchive(source);
    await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-large",
      "17",
      "en",
    );
    expect(batches).toHaveBeenCalledTimes(2);
    expect(
      Math.max(...batches.mock.calls.map(([statements]) => statements.length)),
    ).toBeLessThan(50);
    expect(maxBindings).toBeLessThanOrEqual(100);
    const restored = await rows(
      "SELECT id, root_id, reply_to_comment_id FROM comments ORDER BY id",
    );
    expect(restored).toHaveLength(2101);
    expect(restored[2100]).toMatchObject({
      root_id: restored[0].id,
      reply_to_comment_id: restored[2099].id,
    });
    expect(await rows("SELECT id FROM page_views")).toHaveLength(1101);
    await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-large",
      "17",
      "en",
    );
    expect(await rows("SELECT id FROM comments")).toHaveLength(2101);
  }, 20000);
  it.each([
    "title",
    "summary",
    "updated_at",
    "tag",
    "category",
  ])("preserves an author's %s edit to a reservation without any partial import writes", async (kind) => {
    const source = archive();
    await storage.binding.exec(
      "CREATE TRIGGER pause_restore BEFORE UPDATE OF status ON posts WHEN NEW.status='published' BEGIN SELECT RAISE(ABORT,'pause'); END",
    );
    await expect(
      restoreNativePost(
        env,
        {},
        source,
        source.posts[0],
        "task-edited",
        "17",
        "en",
      ),
    ).rejects.toThrow("pause");
    await storage.binding.exec("DROP TRIGGER pause_restore");
    const checkpoint = (await readImportCheckpoint(env, "task-edited", "17"))!;
    if (kind === "tag") {
      await storage.binding.exec(
        "INSERT INTO tags(name) VALUES ('Author edit')",
      );
      await storage.binding
        .prepare(
          "INSERT INTO post_tags(post_id,tag_id) SELECT ?,id FROM tags WHERE name='Author edit'",
        )
        .bind(checkpoint.postId)
        .run();
    } else if (kind === "category") {
      await storage.binding.exec(
        "INSERT INTO categories(name) VALUES ('Author edit')",
      );
      await storage.binding
        .prepare(
          "INSERT INTO post_categories(post_id,category_id) SELECT ?,id FROM categories WHERE name='Author edit'",
        )
        .bind(checkpoint.postId)
        .run();
    } else
      await storage.binding
        .prepare(`UPDATE posts SET ${kind}=? WHERE id=?`)
        .bind(
          kind === "updated_at" ? 1577934246 : "Author edit",
          checkpoint.postId,
        )
        .run();
    const snapshot = await Promise.all(
      [
        "posts",
        "tags",
        "categories",
        "post_tags",
        "post_categories",
        "comments",
        "page_views",
        "media",
        "post_media",
      ].map((table) => rows(`SELECT * FROM ${table}`)),
    );
    await expect(
      restoreNativePost(
        env,
        {},
        source,
        source.posts[0],
        "task-edited",
        "17",
        "en",
      ),
    ).rejects.toThrow("reservation changed");
    await cleanupIncompleteImports(env, "task-edited");
    const after = await Promise.all(
      [
        "posts",
        "tags",
        "categories",
        "post_tags",
        "post_categories",
        "comments",
        "page_views",
        "media",
        "post_media",
      ].map((table) => rows(`SELECT * FROM ${table}`)),
    );
    expect(after).toEqual(snapshot);
    expect((await readImportCheckpoint(env, "task-edited", "17"))?.phase).toBe(
      "reserved",
    );
  });
  it("cleans only untouched failed reservations, retains receipts and leaves successful media alone", async () => {
    const source = archive();
    source.media = [
      {
        id: "m1",
        provider: "r2",
        key: "x.png",
        path: "media/x.png",
        fileName: "x.png",
        mimeType: "image/png",
        sizeInBytes: 1,
        createdAt: at,
      },
    ];
    source.posts[0].contentJson = {
      type: "doc",
      content: [{ type: "image", attrs: { src: "/images/x.png" } }],
    };
    await storage.binding.exec(
      "CREATE TRIGGER fail_cleanup BEFORE UPDATE OF status ON posts WHEN NEW.status='published' BEGIN SELECT RAISE(ABORT,'late'); END",
    );
    await expect(
      restoreNativePost(
        env,
        { "media/x.png": new Uint8Array([1]) },
        source,
        source.posts[0],
        "task-cleanup",
        "17",
        "en",
      ),
    ).rejects.toThrow();
    expect(objects.size).toBe(1);
    await cleanupIncompleteImports(env, "task-cleanup");
    await cleanupIncompleteImports(env, "task-cleanup");
    expect(objects.size).toBe(0);
    expect(await rows("SELECT * FROM posts")).toHaveLength(0);
    expect(
      await readImportCheckpoint(env, "task-cleanup", "17"),
    ).not.toBeNull();
  });
});

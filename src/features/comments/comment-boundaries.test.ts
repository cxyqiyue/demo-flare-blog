import type { JSONContent } from "@tiptap/react";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GetAllCommentsInputSchema,
  GetCommentsByTargetInputSchema,
  GetMyCommentsInputSchema,
  GetRepliesByRootIdInputSchema,
} from "@/features/comments/comments.schema";
import {
  createComment,
  deleteComment,
  getAllComments,
  getMyComments,
  getRepliesByRootId,
  getRootCommentsByTarget,
} from "@/features/comments/comments.service";
import * as CommentRepo from "@/features/comments/data/comments.data";
import { sanitizeCommentContent } from "@/features/comments/utils/comment-content";
import { CommentsTable, PostsTable, user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/posts/services/posts.service", () => ({
  findPostById: vi.fn(),
}));
const dangerous = {
  type: "doc",
  content: [
    { type: "htmlBlock", attrs: { html: '<img src=x onerror="alert(1)">' } },
    {
      type: "paragraph",
      attrs: { style: "color:red", onclick: "alert(2)" },
      content: [
        {
          type: "text",
          text: "Safe text",
          marks: [
            {
              type: "link",
              attrs: { href: "javascript:alert(3)", onclick: "alert(4)" },
            },
          ],
        },
        {
          type: "image",
          attrs: {
            src: "data:image/svg+xml,<svg onload=alert(1)>",
            onerror: "alert(5)",
          },
        },
      ],
    },
    {
      type: "codeBlock",
      attrs: { highlightedHtml: '<img onerror="alert(6)">' },
      content: [{ type: "text", text: "const x = 1;" }],
    },
  ],
};
const ordinary = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "Hello",
          marks: [
            { type: "bold" },
            { type: "link", attrs: { href: "https://example.com/path" } },
          ],
        },
        { type: "image", attrs: { src: "/image.jpg", alt: "Photo" } },
      ],
    },
  ],
};
let storage: ReturnType<typeof createNodeD1>;
let context: AuthContext & { executionCtx: ExecutionContext };
beforeEach(async () => {
  storage = createNodeD1();
  context = {
    db: storage.db,
    env: {
      DB: storage.binding,
      DOMAIN: "example.com",
      LOCALE: "en",
      BETTER_AUTH_SECRET: "test-secret",
      BETTER_AUTH_URL: "https://example.com",
      ADMIN_EMAIL: "super@example.com",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
    } as unknown as Env,
    session: {
      user: {
        id: "reader",
        name: "Reader",
        email: "reader@example.com",
        role: "admin",
      },
    },
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as AuthContext & { executionCtx: ExecutionContext };
  await storage.db.insert(user).values([
    {
      id: "reader",
      name: "Reader",
      email: "reader@example.com",
      role: "admin",
    },
    {
      id: "author",
      name: "Author",
      email: "author@example.com",
      role: "admin",
    },
  ]);
  await storage.db.insert(PostsTable).values({
    id: 1,
    authorId: "author",
    title: "Public",
    slug: "public",
    status: "published",
    publicContentJson: ordinary,
    contentJson: ordinary,
    publishedAt: new Date("2020-01-01"),
  });
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("comment content boundaries", () => {
  it("preserves safe formatting and images while removing untrusted attributes", () => {
    expect(sanitizeCommentContent(ordinary)).toMatchObject({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Hello",
              marks: [
                { type: "bold" },
                {
                  type: "link",
                  attrs: {
                    href: "https://example.com/path",
                    rel: "noopener noreferrer nofollow ugc",
                    target: "_blank",
                  },
                },
              ],
            },
            { type: "image", attrs: { src: "/image.jpg", alt: "Photo" } },
          ],
        },
      ],
    });
    const sanitized = sanitizeCommentContent(dangerous);
    expect(JSON.stringify(sanitized)).not.toMatch(
      /highlightedHtml|"htmlBlock"|javascript:|data:image|"onerror"|"onclick"|"style"/,
    );
    expect(sanitized?.content?.[0].content?.[0].text).toBe(
      '<img src=x onerror="alert(1)">',
    );
  });
  it.each([
    "javascript:alert(1)",
    "jav\nascript:alert(1)",
    "data:text/html,x",
    "//attacker.example.com/x",
    "\\attacker.example.com/x",
  ])("rejects executable or ambiguous URLs %s", (href) => {
    const sanitized = sanitizeCommentContent({
      type: "doc",
      content: [
        {
          type: "text",
          text: "link",
          marks: [{ type: "link", attrs: { href } }],
        },
        { type: "image", attrs: { src: href } },
      ],
    });
    expect(sanitized).toEqual({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "link" }] },
      ],
    });
  });
  it("handles corrupt, cyclic and deeply nested input without a crash", () => {
    expect(sanitizeCommentContent(null)).toBeNull();
    const cyclic: JSONContent = { type: "doc", content: [] };
    cyclic.content?.push(cyclic);
    expect(sanitizeCommentContent(cyclic)).toEqual({
      type: "doc",
      content: [],
    });
    let nested: JSONContent = { type: "text", text: "deep" };
    for (let i = 0; i < 100; i++)
      nested = { type: "unknown", content: [nested] };
    expect(sanitizeCommentContent(nested)).toEqual({
      type: "doc",
      content: [],
    });
  });
  it("sanitizes before persistence and all public, personal and admin reads", async () => {
    const created = await createComment(context, {
      postId: 1,
      content: dangerous,
    });
    expect(created.error).toBeNull();
    const row = await CommentRepo.findCommentById(storage.db, 1);
    expect(row?.content).toEqual(sanitizeCommentContent(dangerous));
    await storage.db
      .update(CommentsTable)
      .set({ content: dangerous })
      .where(eq(CommentsTable.id, 1));
    const expected = sanitizeCommentContent(dangerous);
    expect(
      (await getRootCommentsByTarget(context, { postId: 1 })).items[0].content,
    ).toEqual(expected);
    expect((await getMyComments(context, {}))[0].content).toEqual(expected);
    expect(
      (await getAllComments({ ...context, session: undefined }, {})).items[0]
        .content,
    ).toEqual(expected);
  });
  it("hides deleted comment content, author and AI diagnostics", async () => {
    await storage.db.insert(CommentsTable).values({
      id: 1,
      postId: 1,
      userId: "reader",
      content: dangerous,
      status: "deleted",
      aiReason: "Private moderation detail",
    });
    const result = await getRootCommentsByTarget(context, { postId: 1 });
    expect(result.items[0]).toMatchObject({
      content: { type: "doc", content: [] },
      user: null,
      userId: null,
      aiReason: null,
    });
  });
});

describe("comment deletion current Post access", () => {
  beforeEach(async () => {
    await storage.db.insert(CommentsTable).values({
      id: 1,
      postId: 1,
      userId: "reader",
      content: ordinary,
      status: "published",
    });
  });
  it("lets an authorized owner delete their own comment", async () => {
    expect((await deleteComment(context, { id: 1 })).error).toBeNull();
    expect((await CommentRepo.findCommentById(storage.db, 1))?.status).toBe(
      "deleted",
    );
  });
  it.each([
    { visibility: "private" as const },
    { visibility: "password" as const, passwordHash: "rotated" },
    { status: "draft" as const },
    { publishedAt: new Date("2099-01-01") },
  ])("blocks an owner's deletion when parent access is revoked %j", async (change) => {
    await storage.db.update(PostsTable).set(change).where(eq(PostsTable.id, 1));
    expect((await deleteComment(context, { id: 1 })).error?.reason).toBe(
      "PERMISSION_DENIED",
    );
    expect((await CommentRepo.findCommentById(storage.db, 1))?.status).toBe(
      "published",
    );
  });
  it("does not grant regular admins moderator deletion power", async () => {
    await storage.db
      .update(CommentsTable)
      .set({ userId: "author" })
      .where(eq(CommentsTable.id, 1));
    expect((await deleteComment(context, { id: 1 })).error?.reason).toBe(
      "PERMISSION_DENIED",
    );
  });
  it("allows the configured super-admin to delete a private Post comment", async () => {
    await storage.db
      .update(PostsTable)
      .set({ visibility: "private" })
      .where(eq(PostsTable.id, 1));
    const elevated = {
      ...context,
      session: {
        ...context.session,
        user: { ...context.session.user, email: "super@example.com" },
      },
    };
    expect((await deleteComment(elevated, { id: 1 })).error).toBeNull();
  });
});

describe("comment pagination boundaries", () => {
  const schemas = [
    GetCommentsByTargetInputSchema,
    GetRepliesByRootIdInputSchema,
    GetMyCommentsInputSchema,
    GetAllCommentsInputSchema,
  ];
  it.each([
    { limit: 0 },
    { limit: -1 },
    { limit: 101 },
    { limit: 1.5 },
    { limit: Number.POSITIVE_INFINITY },
    { offset: -1 },
    { offset: 0.5 },
  ])("rejects unsafe public, reply, personal and admin input %j", (pagination) => {
    for (const schema of schemas)
      expect(
        schema.safeParse({ postId: 1, rootId: 1, ...pagination }).success,
      ).toBe(false);
  });
  it("bounds every repository query even when called without schema validation", async () => {
    const comments = Array.from({ length: 105 }, (_, index) => ({
      id: index + 1,
      postId: 1,
      userId: "reader",
      status: "published" as const,
      content: ordinary,
    }));
    await storage.db.insert(CommentsTable).values(comments);
    await storage.db.insert(CommentsTable).values(
      Array.from({ length: 105 }, (_, index) => ({
        id: index + 200,
        postId: 1,
        rootId: 1,
        userId: "reader",
        status: "published" as const,
        content: ordinary,
      })),
    );
    const options = { limit: 10_000, offset: -9 };
    expect(
      await CommentRepo.getRootCommentsByTarget(
        storage.db,
        { postId: 1 },
        options,
      ),
    ).toHaveLength(100);
    expect(
      await CommentRepo.getRepliesByRootId(
        storage.db,
        { postId: 1 },
        1,
        options,
      ),
    ).toHaveLength(100);
    expect(
      await CommentRepo.getCommentsByUserId(storage.db, "reader", options),
    ).toHaveLength(100);
    expect(await CommentRepo.getAllComments(storage.db, options)).toHaveLength(
      100,
    );
    expect(
      await CommentRepo.getAllComments(storage.db, {
        limit: Number.POSITIVE_INFINITY,
        offset: Number.NaN,
      }),
    ).toHaveLength(20);
    expect(
      await CommentRepo.getAllComments(storage.db, { limit: -3 }),
    ).toHaveLength(1);
    expect(
      (await getRepliesByRootId(context, { postId: 1, rootId: 1, limit: 100 }))
        .items,
    ).toHaveLength(100);
  });
});

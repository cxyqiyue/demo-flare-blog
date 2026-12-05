import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  record: vi.fn(),
  read: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  workflow: vi.fn(),
  createRevision: vi.fn(),
  restoreRevision: vi.fn(),
  deleteRevisions: vi.fn(),
  readRevision: vi.fn(),
  listRevisions: vi.fn(),
  upload: vi.fn(),
  parse: vi.fn(),
  generateSlug: vi.fn(),
  previewSummary: vi.fn(),
  generateArticle: vi.fn(),
  events: [] as string[],
}));
vi.mock("./automation", () => ({
  AutomationStore: class {
    authorizeWrite(...args: unknown[]) {
      return mocks.authorize(...args);
    }
    recordDraft(...args: unknown[]) {
      return mocks.record(...args);
    }
  },
}));
vi.mock("@/features/posts/services/posts.service", () => ({
  findPostById: mocks.read,
  createEmptyPost: mocks.create,
  updatePost: mocks.update,
  deletePost: mocks.remove,
  startPostProcessWorkflow: mocks.workflow,
  generateSlug: mocks.generateSlug,
  previewSummary: mocks.previewSummary,
  generateArticle: mocks.generateArticle,
}));
vi.mock("@/features/posts/services/post-revisions.service", () => ({
  createPostRevision: mocks.createRevision,
  restorePostRevision: mocks.restoreRevision,
  deletePostRevisions: mocks.deleteRevisions,
  findPostRevisionById: mocks.readRevision,
  listPostRevisions: mocks.listRevisions,
}));
vi.mock("@/features/media/service/media.service", () => ({
  upload: mocks.upload,
}));
vi.mock("@/features/tags/tags.service", () => ({ getTags: vi.fn() }));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: mocks.parse,
}));
vi.mock("@/features/import-export/utils/markdown-serializer", () => ({
  jsonContentToMarkdown: () => "rendered",
}));

import * as Adapters from "./adapters";
import { AgentApiError } from "./contracts";

type Context = Parameters<typeof Adapters.updatePost>[0];
const identity = {
  ownerId: "owner",
  keyId: "a".repeat(24),
  mode: "api",
  generation: 7,
} as const;
const context = { env: { DB: {} }, automation: identity } as unknown as Context;
const approvalId = "33530b74-2a12-4bba-9c48-297eb0203133";
function post(token = "before", status: "draft" | "published" = "draft") {
  return {
    id: 1,
    title: "Draft",
    summary: null,
    slug: "draft",
    status,
    visibility: "private",
    readTimeInMinutes: 1,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    publishedAt: null,
    pinnedAt: null,
    saveToken: token,
    contentJson: null,
    password: "secret",
  };
}
function revision() {
  return {
    id: 9,
    postId: 1,
    reason: "manual",
    createdAt: new Date(0),
    snapshotJson: {
      title: "Before",
      summary: null,
      slug: "before",
      status: "draft",
      publishedAt: null,
      readTimeInMinutes: 1,
      tagIds: [],
      categoryId: null,
      contentJson: null,
    },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.events.length = 0;
  mocks.authorize.mockImplementation(async () => {
    mocks.events.push("authorize");
  });
  mocks.record.mockImplementation(async () => {
    mocks.events.push("record");
  });
  mocks.create.mockImplementation(async () => {
    mocks.events.push("create");
    return { id: 1 };
  });
  mocks.read.mockResolvedValue(post());
  mocks.update.mockImplementation(async () => {
    mocks.events.push("update");
    return { data: { id: 1, saveToken: "after" }, error: null };
  });
  mocks.remove.mockResolvedValue({ data: { success: true }, error: null });
  mocks.workflow.mockResolvedValue({ data: { success: true }, error: null });
  mocks.parse.mockResolvedValue({ type: "doc", content: [] });
  mocks.readRevision.mockResolvedValue(revision());
  mocks.createRevision.mockResolvedValue({
    data: { created: true, revision: revision() },
    error: null,
  });
  mocks.restoreRevision.mockResolvedValue({
    data: { success: true },
    error: null,
  });
  mocks.deleteRevisions.mockResolvedValue({
    data: { deletedIds: [9], deletedCount: 1 },
    error: null,
  });
});

describe("shared Post automation adapters", () => {
  it("records a new draft before editing and refuses initial publication", async () => {
    await Adapters.createPost(context, {
      title: "Seed",
      authorId: "another-author",
    });
    expect(mocks.events).toEqual(["create", "record", "authorize", "update"]);
    expect(mocks.record).toHaveBeenCalledWith(identity, 1);
    expect(mocks.update).toHaveBeenCalledWith(context, {
      id: 1,
      saveToken: "before",
      data: { title: "Seed", authorId: "another-author" },
    });
    await expect(
      Adapters.createPost(context, { status: "published" as "draft" }),
    ).rejects.toThrow();
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
  it("does not edit or return a draft if provenance registration fails", async () => {
    mocks.record.mockRejectedValue(
      new AgentApiError("DRAFT_PROVENANCE_REJECTED", 403, "denied"),
    );
    await expect(
      Adapters.createPost(context, { title: "Seed" }),
    ).rejects.toMatchObject({ code: "DRAFT_PROVENANCE_REJECTED" });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("preserves raw editor content and literal Markdown escapes", async () => {
    const contentJson = {
      type: "doc",
      content: [{ type: "custom", attrs: { value: "\\n" } }],
    };
    await Adapters.updatePost(context, 1, {
      saveToken: "before",
      approvalId,
      data: { contentJson, skillId: 3 },
    });
    expect(mocks.parse).not.toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalledWith(context, {
      id: 1,
      saveToken: "before",
      data: { contentJson, skillId: 3 },
    });
    const markdown = "line\\n literal\\t C:\\path\n\n```txt\n\\n\n```";
    await Adapters.updatePost(context, 1, {
      saveToken: "before",
      data: { contentMarkdown: markdown },
    });
    expect(mocks.parse).toHaveBeenCalledWith(markdown);
    expect(mocks.authorize).toHaveBeenCalledWith(identity, {
      postId: 1,
      saveToken: "before",
      approvalId,
      action: "update",
    });
  });
  it("uses a separate pin action and rejects mixed pin/content patches before authorization", async () => {
    await Adapters.updatePost(context, 1, {
      saveToken: "before",
      approvalId,
      data: { pinnedAt: "2026-12-05T00:00:00Z" },
    });
    expect(mocks.authorize).toHaveBeenCalledWith(identity, {
      postId: 1,
      saveToken: "before",
      approvalId,
      action: "pin",
    });
    expect(mocks.update).toHaveBeenCalledWith(context, {
      id: 1,
      saveToken: "before",
      data: { pinnedAt: new Date("2026-12-05T00:00:00Z") },
    });
    await expect(
      Adapters.updatePost(context, 1, {
        saveToken: "before",
        data: { pinnedAt: null, title: "hidden edit" },
      }),
    ).rejects.toThrow();
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
  });
  it("never reaches a mutation service after a denied or missing automation identity", async () => {
    mocks.authorize.mockRejectedValue(
      new AgentApiError("APPROVAL_REQUIRED", 403, "denied"),
    );
    await expect(
      Adapters.updatePost(context, 1, {
        saveToken: "before",
        data: { title: "change" },
      }),
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await expect(
      Adapters.deletePost(context, 1, { saveToken: "before" }),
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await expect(
      Adapters.updatePost({ ...context, automation: undefined }, 1, {
        saveToken: "before",
        data: { title: "change" },
      }),
    ).rejects.toMatchObject({ code: "AUTOMATION_REQUIRED" });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("does not consume an approval for a known stale publication token", async () => {
    mocks.read.mockResolvedValue(post("newer"));
    await expect(
      Adapters.postAction(context, 1, {
        saveToken: "before",
        action: "publish",
        approvalId,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.workflow).not.toHaveBeenCalled();
  });
  it("publishes explicitly with the status update token and returns publication failures for reconciliation", async () => {
    await Adapters.postAction(context, 1, {
      saveToken: "before",
      action: "publish",
      approvalId,
      clientToday: "2026-12-05",
    });
    expect(mocks.authorize).toHaveBeenCalledWith(identity, {
      postId: 1,
      saveToken: "before",
      approvalId,
      action: "publish",
    });
    expect(mocks.workflow).toHaveBeenCalledWith(context, {
      id: 1,
      saveToken: "after",
      status: "published",
      clientToday: "2026-12-05",
    });
    mocks.workflow.mockResolvedValue({
      data: null,
      error: { reason: "POST_SAVE_CONFLICT" },
    });
    await expect(
      Adapters.postAction(context, 1, {
        saveToken: "before",
        action: "publish",
        approvalId,
      }),
    ).rejects.toMatchObject({ code: "POST_SAVE_CONFLICT", status: 409 });
  });
  it("binds restoration/deletion to the exact revision and backs up only the approved token", async () => {
    await Adapters.restoreRevision(context, 1, 9, "before", approvalId);
    expect(mocks.authorize).toHaveBeenCalledWith(identity, {
      postId: 1,
      saveToken: "before",
      approvalId,
      action: "restore",
      revisionId: 9,
    });
    await Adapters.deleteRevision(context, 1, 9, {
      saveToken: "before",
      approvalId,
    });
    expect(mocks.authorize).toHaveBeenCalledWith(identity, {
      postId: 1,
      saveToken: "before",
      approvalId,
      action: "revision-delete",
      revisionId: 9,
    });
    expect(mocks.deleteRevisions).toHaveBeenCalledWith(context, {
      postId: 1,
      revisionIds: [9],
      saveToken: "before",
    });
    await Adapters.createRevision(context, 1, {
      saveToken: "before",
      approvalId,
    });
    expect(mocks.createRevision).toHaveBeenCalledWith(context, {
      postId: 1,
      saveToken: "before",
      reason: "manual",
    });
  });
  it("runs editor helpers without saving, publishing or changing configuration", async () => {
    mocks.generateSlug.mockResolvedValue({ slug: "generated" });
    mocks.previewSummary.mockResolvedValue({ summary: "summary" });
    mocks.generateArticle.mockResolvedValue({
      markdown: "# title",
      content: null,
    });
    expect(await Adapters.generateSlug(context, { title: "A title" })).toEqual({
      slug: "generated",
    });
    expect(
      await Adapters.previewSummary(context, { contentMarkdown: "body" }),
    ).toEqual({ summary: "summary" });
    expect(
      await Adapters.generateArticle(context, { outline: "outline" }),
    ).toHaveProperty("markdown", "# title");
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.workflow).not.toHaveBeenCalled();
  });
  it("uploads only one Post-bound image after its exact action authorization", async () => {
    mocks.upload.mockResolvedValue({
      data: {
        id: 2,
        key: "posts/1/image.png",
        fileName: "image.png",
        mimeType: "image/png",
        sizeInBytes: 3,
        width: null,
        height: null,
        createdAt: new Date(0),
      },
      error: null,
    });
    const form = new FormData();
    form.append("image", new File(["png"], "image.png", { type: "image/png" }));
    form.append("saveToken", "before");
    form.append("approvalId", approvalId);
    await Adapters.uploadMedia(context, 1, form, "https://blog.example");
    expect(mocks.authorize).toHaveBeenCalledWith(identity, {
      postId: 1,
      saveToken: "before",
      approvalId,
      action: "upload",
    });
    expect(mocks.upload).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        folder: "posts/1",
        origin: "https://blog.example",
      }),
    );
    form.append("folder", "other-area");
    await expect(
      Adapters.uploadMedia(context, 1, form, "https://blog.example"),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });
});

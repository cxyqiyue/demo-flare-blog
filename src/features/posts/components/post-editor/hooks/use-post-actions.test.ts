// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { Tag } from "@/features/tags/tags.schema";
import { createElement, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  start: vi.fn(),
  slug: vi.fn(),
  summary: vi.fn(),
  generateTags: vi.fn(),
  createTag: vi.fn(),
  plainText: vi.fn(),
}));
vi.mock("@/features/posts/api/posts.admin.api", () => ({
  startPostProcessWorkflowFn: api.start,
  generateSlugFn: api.slug,
  previewSummaryFn: api.summary,
}));
vi.mock("@/features/tags/api/tags.api", () => ({
  createTagFn: api.createTag,
  generateTagsFn: api.generateTags,
}));
vi.mock("@/features/tags/queries", () => ({
  TAGS_KEYS: { all: ["tags"], adminList: () => ["tags", "admin", "list"] },
}));
vi.mock("@/features/posts/utils/content", () => ({
  convertToPlainText: api.plainText,
  slugify: () => "post",
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { defaultPostData, type PostEditorData } from "../types";
import { useAutoSave } from "./use-auto-save";
import { usePostActions } from "./use-post-actions";

function wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { mutations: { retry: false } } }),
  );
  return createElement(QueryClientProvider, { client }, children);
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  api.start
    .mockReset()
    .mockResolvedValue({ data: { id: 7, saveToken: "published-token" } });
  api.slug.mockReset().mockResolvedValue({ slug: "generated" });
  api.summary.mockReset().mockResolvedValue({ summary: "generated summary" });
  api.generateTags.mockReset().mockResolvedValue([]);
  api.createTag.mockReset().mockResolvedValue({ data: { id: 3 } });
  api.plainText
    .mockReset()
    .mockImplementation(
      (value: PostEditorData["contentJson"]) =>
        value?.content
          ?.map(
            (node) =>
              node.content?.map((part) => part.text ?? "").join("") ?? "",
          )
          .join("\n") ?? "",
    );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("publish current editor data", () => {
  it.each([
    ["visibility", "password"],
    ["password", "secret"],
    ["passwordChannel", "https://example.com"],
    ["passwordHint", "ask me"],
  ] as const)("marks an independent %s edit out of sync", (field, value) => {
    const initial = { ...defaultPostData, isSynced: true };
    const { result, rerender } = renderHook(
      ({ post }) =>
        usePostActions({
          postId: 7,
          post,
          initialData: initial,
          setPost: vi.fn(),
          setError: vi.fn(),
          allTags: [],
          saveBeforePublish: vi.fn(),
        }),
      { initialProps: { post: initial }, wrapper },
    );
    expect(result.current.isDirty).toBe(false);
    rerender({ post: { ...initial, [field]: value } });
    expect(result.current.isDirty).toBe(true);
  });

  it("waits for saving instead of racing the 1500ms debounce", async () => {
    const saved = deferred();
    const initial = { ...defaultPostData, isSynced: true };
    const onSave = vi.fn((): Promise<{ saveToken?: string } | undefined> => saved.promise as Promise<{ saveToken?: string } | undefined>);
    const { result, rerender } = renderHook(
      ({ post }) => {
        const auto = useAutoSave({ post, onSave });
        return usePostActions({
          postId: 7,
          post,
          initialData: initial,
          setPost: vi.fn(),
          setError: vi.fn(),
          allTags: [],
          saveBeforePublish: auto.flushSave,
        });
      },
      { initialProps: { post: initial }, wrapper },
    );
    const current: PostEditorData = {
      ...initial,
      visibility: "password",
      password: "new-secret",
    };
    rerender({ post: current });
    await act(async () => {
      result.current.handleProcessData();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(current);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499);
    });
    expect(api.start).not.toHaveBeenCalled();
    await act(async () => {
      saved.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.start).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ id: 7, status: current.status }),
    });
    expect(result.current.isDirty).toBe(false);
  });

  it("retains dirty state and resets the lock for workflow business errors", async () => {
    api.start.mockResolvedValue({ error: { reason: "POST_STATE_CHANGED" } });
    const initial = { ...defaultPostData, isSynced: false };
    const { result } = renderHook(
      () =>
        usePostActions({
          postId: 7,
          post: initial,
          initialData: initial,
          setPost: vi.fn(),
          setError: vi.fn(),
          allTags: [],
          saveBeforePublish: async () => initial,
        }),
      { wrapper },
    );
    await act(async () => {
      result.current.handleProcessData();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.processState).toBe("IDLE");
    expect(result.current.isDirty).toBe(true);
    await act(async () => {
      result.current.handleProcessData();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.start).toHaveBeenCalledTimes(2);
  });
  it("does not publish when the current save fails", async () => {
    const saveBeforePublish = vi
      .fn()
      .mockRejectedValue(new Error("save failed"));
    const initial = { ...defaultPostData };
    const { result } = renderHook(
      () =>
        usePostActions({
          postId: 7,
          post: initial,
          initialData: initial,
          setPost: vi.fn(),
          setError: vi.fn(),
          allTags: [],
          saveBeforePublish,
        }),
      { wrapper },
    );
    await act(async () => {
      result.current.handleProcessData();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.start).not.toHaveBeenCalled();
    expect(result.current.processState).toBe("IDLE");
  });
});

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const contentA = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }],
};
const contentB = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }],
};
function editable(
  options: { post?: Partial<PostEditorData>; allTags?: Array<Tag> } = {},
) {
  const initial = {
    ...defaultPostData,
    title: "Original",
    slug: "original",
    summary: "Original summary",
    contentJson: contentA,
    ...options.post,
  };
  const onSave = vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(
    ({ postId, initialData }) => {
      const [post, setPost] = useState<PostEditorData>(initialData);
      useEffect(() => setPost(initialData), [postId, initialData]);
      const auto = useAutoSave({ post, onSave });
      const actions = usePostActions({
        postId,
        post,
        initialData,
        setPost,
        setError: vi.fn(),
        allTags: options.allTags ?? [],
        saveBeforePublish: auto.flushSave,
      });
      return { post, setPost, auto, ...actions };
    },
    { initialProps: { postId: 7, initialData: initial }, wrapper },
  );
  return { ...hook, initial, onSave };
}

describe("generation request editor lifecycles", () => {
  it.each([
    "manual",
    "source",
  ])("keeps a newer %s summary edit and autosave state", async (edit) => {
    const response = pending<{ summary: string }>();
    api.summary.mockReturnValue(response.promise);
    const view = editable();
    await act(async () => {
      view.result.current.handleGenerateSummary();
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() =>
      view.result.current.setPost((post) =>
        edit === "manual"
          ? { ...post, summary: "Hand-written" }
          : { ...post, contentJson: contentB },
      ),
    );
    await act(async () => {
      response.resolve({ summary: "Stale generated summary" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.post.summary).toBe(
      edit === "manual" ? "Hand-written" : "Original summary",
    );
    expect(view.result.current.isDirty).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(view.onSave).toHaveBeenLastCalledWith(view.result.current.post);
    expect(view.result.current.auto.isDirty).toBe(false);
  });

  it.each([
    "success",
    "failure",
  ])("does not overwrite a manual slug on generation %s", async (outcome) => {
    const response = pending<{ slug: string }>();
    api.slug.mockReturnValue(response.promise);
    const view = editable();
    await act(async () => {
      view.result.current.handleGenerateSlug();
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() =>
      view.result.current.setPost((post) => ({ ...post, slug: "hand-edited" })),
    );
    await act(async () => {
      if (outcome === "success") response.resolve({ slug: "stale-slug" });
      else response.reject(new Error("offline"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.post.slug).toBe("hand-edited");
    expect(view.result.current.isGeneratingSlug).toBe(false);
  });

  it("continues auto-generation with the newest title after an older request settles", async () => {
    const first = pending<{ slug: string }>();
    const latest = pending<{ slug: string }>();
    api.slug
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(latest.promise);
    const view = editable();
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        title: "First title",
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        title: "Intermediate title",
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        title: "Latest title",
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(api.slug).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.resolve({ slug: "obsolete" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.post.slug).toBe("original");
    expect(api.slug).toHaveBeenCalledTimes(2);
    expect(api.slug).toHaveBeenLastCalledWith({
      data: { title: "Latest title", excludeId: 7 },
    });
    await act(async () => {
      latest.resolve({ slug: "latest-title" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.post.slug).toBe("latest-title");
  });

  it("does not let a queued automatic title erase a later manual slug", async () => {
    const response = pending<{ slug: string }>();
    api.slug.mockReturnValue(response.promise);
    const view = editable();
    act(() =>
      view.result.current.setPost((post) => ({ ...post, title: "First" })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    act(() =>
      view.result.current.setPost((post) => ({ ...post, title: "Latest" })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    act(() =>
      view.result.current.setPost((post) => ({ ...post, slug: "keep-this" })),
    );
    await act(async () => {
      response.resolve({ slug: "stale" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.slug).toHaveBeenCalledTimes(1);
    expect(view.result.current.post.slug).toBe("keep-this");
  });

  it("uses the guarded original source for a valid slug fallback and unlocks a summary failure", async () => {
    const failed = pending<{ slug: string }>();
    api.slug.mockReturnValue(failed.promise);
    api.summary.mockRejectedValue(new Error("summary unavailable"));
    const view = editable();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      view.result.current.handleGenerateSlug();
      view.result.current.handleGenerateSummary();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      failed.reject(new Error("offline"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.post.slug).toBe("post");
    expect(view.result.current.isGeneratingSummary).toBe(false);
    expect(view.result.current.post.summary).toBe("Original summary");
    log.mockRestore();
  });

  it("rejects old summary and fallback results after switching posts", async () => {
    const summary = pending<{ summary: string }>();
    const slug = pending<{ slug: string }>();
    api.summary.mockReturnValue(summary.promise);
    api.slug.mockReturnValue(slug.promise);
    const view = editable();
    await act(async () => {
      view.result.current.handleGenerateSummary();
      view.result.current.handleGenerateSlug();
      await vi.advanceTimersByTimeAsync(0);
    });
    const other = {
      ...view.initial,
      title: "Other post",
      slug: "other",
      summary: "Other summary",
      contentJson: contentB,
    };
    view.rerender({ postId: 8, initialData: other });
    await act(async () => {
      summary.resolve({ summary: "old" });
      slug.reject(new Error("old failure"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.result.current.post).toEqual(other);
    expect(view.result.current.isDirty).toBe(false);
    expect(view.result.current.isGeneratingSummary).toBe(false);
    expect(view.result.current.isGeneratingSlug).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(api.slug).toHaveBeenCalledTimes(1);
    expect(view.result.current.post.slug).toBe("other");
  });

  it("does not call the editor setter after unmount", async () => {
    const response = pending<{ summary: string }>();
    api.summary.mockReturnValue(response.promise);
    const initial = { ...defaultPostData, contentJson: contentA };
    const setPost = vi.fn();
    const view = renderHook(
      () =>
        usePostActions({
          postId: 7,
          post: initial,
          initialData: initial,
          setPost,
          setError: vi.fn(),
          allTags: [],
          saveBeforePublish: async () => initial,
        }),
      { wrapper },
    );
    await act(async () => {
      view.result.current.handleGenerateSummary();
      await vi.advanceTimersByTimeAsync(0);
    });
    view.unmount();
    await act(async () => {
      response.resolve({ summary: "late" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(setPost).not.toHaveBeenCalled();
  });
});

function textContent(text: string): NonNullable<PostEditorData["contentJson"]> {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function testTag(id: number, name: string): Tag {
  return { id, name, createdAt: new Date(0) };
}

const englishContent = textContent(
  Array.from({ length: 401 }, () => "word").join(" "),
);

// These tests use the editor state rather than asserting the implementation's timer shape.
describe("reading-time editor lifecycles", () => {
  it("calculates the current mixed body synchronously and never overwrites a later manual value", async () => {
    const body = textContent(`${"中".repeat(800)} ${"word ".repeat(400)}`);
    const view = editable({
      post: { contentJson: body, readTimeInMinutes: 19 },
    });
    act(() => view.result.current.handleCalculateReadTime());
    expect(view.result.current.post.readTimeInMinutes).toBe(4);
    expect(view.result.current.isCalculatingReadTime).toBe(false);
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        readTimeInMinutes: 23,
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(view.result.current.post.readTimeInMinutes).toBe(23);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("retains the no-content error and does not change the manual value", () => {
    const view = editable({
      post: { contentJson: null, readTimeInMinutes: 9 },
    });
    act(() => view.result.current.handleCalculateReadTime());
    expect(view.result.current.post.readTimeInMinutes).toBe(9);
    expect(toast.error).toHaveBeenCalledWith(
      "editor_action_no_content",
      expect.objectContaining({
        description: "editor_action_no_content_read_time",
      }),
    );
  });

  it("automatically calculates only after the current body debounce", async () => {
    const view = editable({ post: { readTimeInMinutes: 9 } });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        contentJson: englishContent,
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(view.result.current.post.readTimeInMinutes).toBe(9);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(view.result.current.post.readTimeInMinutes).toBe(3);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])("preserves a manual reading-time edit during debounce (round trip: %s)", async (roundTrip) => {
    const view = editable({ post: { readTimeInMinutes: 9 } });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        contentJson: englishContent,
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        readTimeInMinutes: 17,
      })),
    );
    if (roundTrip)
      act(() =>
        view.result.current.setPost((post) => ({
          ...post,
          readTimeInMinutes: 9,
        })),
      );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(view.result.current.post.readTimeInMinutes).toBe(roundTrip ? 9 : 17);
  });

  it("does not calculate the obsolete body while a newer body is still being debounced", async () => {
    const view = editable({ post: { readTimeInMinutes: 9 } });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        contentJson: englishContent,
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        contentJson: textContent("中".repeat(1601)),
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(view.result.current.post.readTimeInMinutes).toBe(9);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(view.result.current.post.readTimeInMinutes).toBe(5);
  });

  it("does not replace the next Post's saved reading time with a pending body calculation", async () => {
    const view = editable({ post: { readTimeInMinutes: 9 } });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        contentJson: englishContent,
      })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    const other = {
      ...view.initial,
      contentJson: textContent("中".repeat(800)),
      readTimeInMinutes: 17,
    };
    view.rerender({ postId: 8, initialData: other });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(view.result.current.post).toEqual(other);
  });

  it("leaves no delayed reading-time update after unmount", async () => {
    const setPost = vi.fn();
    const initial = { ...defaultPostData, contentJson: englishContent };
    const view = renderHook(
      () =>
        usePostActions({
          postId: 7,
          post: initial,
          initialData: initial,
          setPost,
          setError: vi.fn(),
          allTags: [],
          saveBeforePublish: async () => initial,
        }),
      { wrapper },
    );
    act(() => view.result.current.handleCalculateReadTime());
    expect(setPost).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(setPost).toHaveBeenCalledTimes(1);
  });
});

describe("tag generation editor lifecycles", () => {
  it.each([
    "add",
    "remove",
    "round-trip",
  ] as const)("keeps a newer selection after %s instead of restoring generated tags", async (edit) => {
    const response = pending<Array<string>>();
    api.generateTags.mockReturnValue(response.promise);
    const view = editable({
      post: { tagIds: edit === "remove" ? [1] : [] },
      allTags: [testTag(1, "Known")],
    });
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    let operation!: Promise<void>;
    act(() => {
      operation = view.result.current.handleGenerateTags();
    });
    act(() =>
      view.result.current.setPost((post) => ({
        ...post,
        tagIds: edit === "remove" ? [] : [1],
      })),
    );
    if (edit === "round-trip")
      act(() =>
        view.result.current.setPost((post) => ({ ...post, tagIds: [] })),
      );
    const expected = [...view.result.current.post.tagIds];
    await act(async () => {
      response.resolve(["Known", "would-create"]);
      await operation;
    });
    expect(view.result.current.post.tagIds).toEqual(expected);
    expect(api.createTag).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(view.result.current.isGeneratingTags).toBe(false);
  });

  describe.each([
    "title",
    "summary",
    "body",
  ] as const)("%s source changes", (field) => {
    it.each([
      false,
      true,
    ])("rejects a receipt even when source text returns to A (%s)", async (roundTrip) => {
      const response = pending<Array<string>>();
      api.generateTags.mockReturnValue(response.promise);
      const view = editable({ allTags: [testTag(1, "Known")] });
      const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
      let operation!: Promise<void>;
      act(() => {
        operation = view.result.current.handleGenerateTags();
      });
      act(() =>
        view.result.current.setPost((post) =>
          field === "body"
            ? { ...post, contentJson: contentB }
            : { ...post, [field]: "Changed" },
        ),
      );
      if (roundTrip)
        act(() =>
          view.result.current.setPost((post) =>
            field === "body"
              ? { ...post, contentJson: contentA }
              : { ...post, [field]: view.initial[field] },
          ),
        );
      await act(async () => {
        response.resolve(["Known", "would-create"]);
        await operation;
      });
      expect(view.result.current.post.tagIds).toEqual([]);
      expect(api.createTag).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
    });
  });

  it.each([
    "success",
    "failure",
  ] as const)("does not continue after an already-admitted create settles with %s for an obsolete selection", async (outcome) => {
    api.generateTags.mockResolvedValue(["first", "second"]);
    const firstCreate = pending<{ data: { id: number } }>();
    api.createTag.mockReturnValue(firstCreate.promise);
    const view = editable();
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let operation!: Promise<void>;
    await act(async () => {
      operation = view.result.current.handleGenerateTags();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.createTag).toHaveBeenCalledExactlyOnceWith({
      data: { name: "first" },
    });
    act(() =>
      view.result.current.setPost((post) => ({ ...post, tagIds: [12] })),
    );
    await act(async () => {
      if (outcome === "success") firstCreate.resolve({ data: { id: 3 } });
      else firstCreate.reject(new Error("late create failure"));
      await operation;
    });
    expect(api.createTag).toHaveBeenCalledTimes(1);
    expect(view.result.current.post.tagIds).toEqual([12]);
    expect(invalidate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("deduplicates generated names and IDs, skips name conflicts and preserves normal additions", async () => {
    api.generateTags.mockResolvedValue([
      "Selected",
      "Existing",
      "EXISTING",
      "New",
      "NEW",
      "conflict",
      "same-id",
    ]);
    api.createTag
      .mockResolvedValueOnce({ data: { id: 3 } })
      .mockResolvedValueOnce({ error: { reason: "TAG_NAME_ALREADY_EXISTS" } })
      .mockResolvedValueOnce({ data: { id: 3 } });
    const view = editable({
      post: { tagIds: [1] },
      allTags: [testTag(1, "Selected"), testTag(2, "Existing")],
    });
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    await act(async () => {
      await view.result.current.handleGenerateTags();
    });
    expect(api.generateTags).toHaveBeenCalledExactlyOnceWith({
      data: {
        title: view.initial.title,
        summary: view.initial.summary,
        content: JSON.stringify(contentA),
        existingTags: ["Selected", "Existing"],
      },
    });
    expect(api.createTag.mock.calls.map(([input]) => input.data.name)).toEqual([
      "New",
      "conflict",
      "same-id",
    ]);
    expect(view.result.current.post.tagIds).toEqual([1, 2, 3]);
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({
      queryKey: ["tags", "admin", "list"],
    });
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "editor_action_tags_done",
      expect.objectContaining({ description: "editor_action_tags_added" }),
    );
    expect(view.result.current.isGeneratingTags).toBe(false);
  });

  it("keeps normal no-addition feedback when selected tags or name conflicts exhaust the result", async () => {
    api.generateTags.mockResolvedValue(["Known", "conflict"]);
    api.createTag.mockResolvedValue({
      error: { reason: "TAG_NAME_ALREADY_EXISTS" },
    });
    const view = editable({
      post: { tagIds: [1] },
      allTags: [testTag(1, "Known")],
    });
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    await act(async () => {
      await view.result.current.handleGenerateTags();
    });
    expect(view.result.current.post.tagIds).toEqual([1]);
    expect(invalidate).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      "editor_action_tags_done",
      expect.objectContaining({ description: "editor_action_tags_none" }),
    );
  });

  it("admits only one tag-generation request in the same editor", async () => {
    const response = pending<Array<string>>();
    api.generateTags.mockReturnValue(response.promise);
    const view = editable();
    let operation!: Promise<void>;
    act(() => {
      operation = view.result.current.handleGenerateTags();
      void view.result.current.handleGenerateTags();
    });
    expect(api.generateTags).toHaveBeenCalledTimes(1);
    await act(async () => {
      response.resolve([]);
      await operation;
    });
    expect(view.result.current.isGeneratingTags).toBe(false);
  });

  it.each([
    "success",
    "failure",
  ] as const)("does not let an old Post's %s receipt unlock a new session's request", async (outcome) => {
    const first = pending<Array<string>>();
    const second = pending<Array<string>>();
    api.generateTags
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const view = editable({ allTags: [testTag(1, "Known")] });
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    let oldOperation!: Promise<void>;
    let newOperation!: Promise<void>;
    act(() => {
      oldOperation = view.result.current.handleGenerateTags();
    });
    const other = { ...view.initial, title: "Other", contentJson: contentB };
    view.rerender({ postId: 8, initialData: other });
    act(() => {
      newOperation = view.result.current.handleGenerateTags();
    });
    await act(async () => {
      if (outcome === "success") first.resolve(["Known", "old-create"]);
      else first.reject(new Error("old generation failure"));
      await oldOperation;
    });
    expect(view.result.current.isGeneratingTags).toBe(true);
    expect(view.result.current.post).toEqual(other);
    expect(api.createTag).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    await act(async () => {
      second.resolve(["Known"]);
      await newOperation;
    });
    expect(view.result.current.post.tagIds).toEqual([1]);
    expect(view.result.current.isGeneratingTags).toBe(false);
  });

  it("does not revive a request after Post A to B to A even when all original fields match", async () => {
    const response = pending<Array<string>>();
    api.generateTags.mockReturnValue(response.promise);
    const view = editable({ allTags: [testTag(1, "Known")] });
    let operation!: Promise<void>;
    act(() => {
      operation = view.result.current.handleGenerateTags();
    });
    view.rerender({
      postId: 8,
      initialData: { ...view.initial, title: "Other" },
    });
    view.rerender({ postId: 7, initialData: view.initial });
    await act(async () => {
      response.resolve(["Known"]);
      await operation;
    });
    expect(view.result.current.post.tagIds).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    "success",
    "failure",
  ] as const)("ignores %s after tag-generation unmount", async (outcome) => {
    const response = pending<Array<string>>();
    api.generateTags.mockReturnValue(response.promise);
    const initial = { ...defaultPostData, contentJson: contentA };
    const setPost = vi.fn();
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = renderHook(
      () =>
        usePostActions({
          postId: 7,
          post: initial,
          initialData: initial,
          setPost,
          setError: vi.fn(),
          allTags: [testTag(1, "Known")],
          saveBeforePublish: async () => initial,
        }),
      { wrapper },
    );
    let operation!: Promise<void>;
    act(() => {
      operation = view.result.current.handleGenerateTags();
    });
    view.unmount();
    await act(async () => {
      if (outcome === "success") response.resolve(["Known", "never-create"]);
      else response.reject(new Error("late failure"));
      await operation;
    });
    expect(setPost).not.toHaveBeenCalled();
    expect(api.createTag).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

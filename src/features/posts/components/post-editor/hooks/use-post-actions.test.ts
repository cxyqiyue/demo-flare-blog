// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, type ReactNode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  start: vi.fn(),
  slug: vi.fn(),
  summary: vi.fn(),
}));
vi.mock("@/features/posts/api/posts.admin.api", () => ({
  startPostProcessWorkflowFn: api.start,
  generateSlugFn: api.slug,
  previewSummaryFn: api.summary,
}));
vi.mock("@/features/tags/api/tags.api", () => ({
  createTagFn: vi.fn(),
  generateTagsFn: vi.fn(),
}));
vi.mock("@/features/tags/queries", () => ({ TAGS_KEYS: { all: ["tags"] } }));
vi.mock("@/features/posts/utils/content", () => ({
  convertToPlainText: () => "",
  slugify: () => "post",
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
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
  api.start.mockReset().mockResolvedValue({ data: { id: 7, saveToken: "published-token" } });
  api.slug.mockReset().mockResolvedValue({ slug: "generated" });
  api.summary.mockReset().mockResolvedValue({ summary: "generated summary" });
});
afterEach(() => {
  cleanup();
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
    const onSave = vi.fn(() => saved.promise);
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
function editable() {
  const initial = {
    ...defaultPostData,
    title: "Original",
    slug: "original",
    summary: "Original summary",
    contentJson: contentA,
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
        allTags: [],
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

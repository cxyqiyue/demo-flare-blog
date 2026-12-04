// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultPostData, type PostEditorData } from "../types";
import { useAutoSave } from "./use-auto-save";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("editor auto-save security metadata", () => {
  it.each([
    ["authorId", "new-author"],
    ["visibility", "password"],
    ["password", "new-secret"],
    ["passwordChannel", "https://example.com/password"],
    ["passwordHint", "Ask the author"],
  ] as const)("saves an independent %s change", async (field, value) => {
    const initial = { ...defaultPostData };
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { result, rerender } = renderHook(
      ({ post }) => useAutoSave({ post, onSave }),
      { initialProps: { post: initial } },
    );
    const changed: PostEditorData = { ...initial, [field]: value };
    rerender({ post: changed });
    expect(result.current.isDirty).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(changed);
    expect(result.current.isDirty).toBe(false);
  });

  it("flushes immediately and serializes newer edits behind an in-flight save", async () => {
    const first = deferred();
    const initial = { ...defaultPostData };
    const onSave = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(undefined);
    const { result, rerender } = renderHook(
      ({ post }) => useAutoSave({ post, onSave }),
      { initialProps: { post: initial } },
    );
    rerender({ post: { ...initial, password: "first" } });
    let flush!: Promise<PostEditorData>;
    await act(async () => {
      flush = result.current.flushSave();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    const latest = { ...initial, password: "second", passwordHint: "updated" };
    rerender({ post: latest });
    let publishingFlush!: Promise<PostEditorData>;
    await act(async () => {
      publishingFlush = result.current.flushSave();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.resolve();
      await Promise.all([flush, publishingFlush]);
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenLastCalledWith(latest);
    expect(await publishingFlush).toBe(latest);
    expect(result.current.isDirty).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("keeps failed saves dirty and rejects the publication flush", async () => {
    const failure = new Error("save failed");
    const onSave = vi.fn().mockRejectedValue(failure);
    const initial = { ...defaultPostData };
    const { result, rerender } = renderHook(
      ({ post }) => useAutoSave({ post, onSave }),
      { initialProps: { post: initial } },
    );
    rerender({ post: { ...initial, password: "unsaved-secret" } });
    await act(async () => {
      await expect(result.current.flushSave()).rejects.toBe(failure);
    });
    expect(result.current.saveStatus).toBe("ERROR");
    expect(result.current.isDirty).toBe(true);
  });

  it("uses each acknowledged token for the newer queued edit", async () => {
    const first = deferred<{ saveToken: string }>();
    const onSave = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue({ saveToken: "token-c" });
    const { result } = renderHook(() => {
      const [post, setPost] = useState<PostEditorData>({
        ...defaultPostData,
        saveToken: "token-a",
      });
      return { ...useAutoSave({ post, onSave, setPost }), post, setPost };
    });
    act(() =>
      result.current.setPost((current) => ({ ...current, title: "first" })),
    );
    let flush!: Promise<PostEditorData>;
    await act(async () => {
      flush = result.current.flushSave();
      await Promise.resolve();
    });
    act(() =>
      result.current.setPost((current) => ({ ...current, title: "second" })),
    );
    await act(async () => {
      first.resolve({ saveToken: "token-b" });
      await flush;
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({
      title: "first",
      saveToken: "token-a",
    });
    expect(onSave.mock.calls[1]?.[0]).toMatchObject({
      title: "second",
      saveToken: "token-b",
    });
    expect(result.current.post).toMatchObject({
      title: "second",
      saveToken: "token-c",
    });
    expect(result.current.isDirty).toBe(false);
  });

  it("stops retries after a conflict until an explicit fresh baseline is accepted", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("POST_SAVE_CONFLICT"))
      .mockResolvedValue({ saveToken: "token-c" });
    const initial: PostEditorData = {
      ...defaultPostData,
      saveToken: "token-a",
    };
    const { result, rerender } = renderHook(
      ({ post }) => useAutoSave({ post, onSave }),
      { initialProps: { post: initial } },
    );
    rerender({ post: { ...initial, title: "unsaved" } });
    await act(async () => {
      await expect(result.current.flushSave()).rejects.toThrow(
        "POST_SAVE_CONFLICT",
      );
    });
    rerender({ post: { ...initial, title: "newer unsaved" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
      await expect(result.current.flushSave()).rejects.toThrow(
        "POST_SAVE_CONFLICT",
      );
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe("POST_SAVE_CONFLICT");
    expect(result.current.isDirty).toBe(true);
    const restored = { ...initial, title: "restored", saveToken: "token-b" };
    act(() => result.current.markSaved(restored));
    rerender({ post: { ...restored, title: "new edit" } });
    await act(async () => {
      await result.current.flushSave();
    });
    expect(onSave).toHaveBeenLastCalledWith({ ...restored, title: "new edit" });
    expect(result.current.error).toBeNull();
    expect(result.current.isDirty).toBe(false);
  });

  it.each([
    "success",
    "conflict",
  ] as const)("ignores a late %s after a restored baseline", async (outcome) => {
    const first = deferred<{ saveToken: string }>();
    const onSave = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue({ saveToken: "after-restore" });
    const setPost = vi.fn();
    const initial: PostEditorData = {
      ...defaultPostData,
      saveToken: "before-restore",
    };
    const { result, rerender } = renderHook(
      ({ post }) => useAutoSave({ post, onSave, setPost }),
      { initialProps: { post: initial } },
    );
    rerender({ post: { ...initial, title: "old in-flight draft" } });
    let flush!: Promise<PostEditorData>;
    await act(async () => {
      flush = result.current.flushSave();
      await Promise.resolve();
    });
    const restored = {
      ...initial,
      title: "restored",
      saveToken: "restored-token",
    };
    act(() => result.current.markSaved(restored));
    rerender({ post: restored });
    await act(async () => {
      if (outcome === "success") first.resolve({ saveToken: "late-old-token" });
      else first.reject(new Error("POST_SAVE_CONFLICT"));
      await flush;
    });
    expect(await flush).toBe(restored);
    expect(setPost).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
    expect(result.current.saveStatus).toBe("SYNCED");
    expect(result.current.isDirty).toBe(false);
    rerender({ post: { ...restored, title: "new edit" } });
    await act(async () => {
      await result.current.flushSave();
    });
    expect(onSave).toHaveBeenLastCalledWith({ ...restored, title: "new edit" });
    expect(result.current.error).toBeNull();
  });
});

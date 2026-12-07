// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCompositionInput } from "./use-composition-input";
import { useUrlSearchInput } from "./use-url-search-input";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function useSearchInput(value: string, commit: (text: string) => void) {
  const [query, onChange, cancel] = useUrlSearchInput(value, commit);
  return useCompositionInput(query, onChange, cancel);
}

describe("composed URL search", () => {
  it("cancels the pre-composition timer, buffers long pauses, and commits final text once", async () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useSearchInput("", commit));
    act(() => result.current.onChange("typed"));
    act(() => result.current.onCompositionStart());
    act(() => result.current.onChange("zhong"));
    expect(result.current.value).toBe("zhong");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(commit).not.toHaveBeenCalled();
    act(() => result.current.onCompositionEnd("中"));
    // Browsers may emit a final input/change after compositionend.
    act(() => result.current.onChange("中"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(commit).toHaveBeenCalledExactlyOnceWith("中");
  });

  it("lets browser history cancel composition and its late end", async () => {
    const commit = vi.fn();
    const { result, rerender } = renderHook(
      ({ value }) => useSearchInput(value, commit),
      { initialProps: { value: "original" } },
    );
    act(() => result.current.onCompositionStart());
    act(() => result.current.onChange("unfinished"));
    rerender({ value: "history" });
    expect(result.current.value).toBe("history");
    act(() => result.current.onCompositionEnd("old final"));
    act(() => result.current.onChange("old final"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.value).toBe("history");
    expect(commit).not.toHaveBeenCalled();
  });

  it("clear cancels the active composition without allowing its late end to return", async () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useSearchInput("original", commit));
    act(() => result.current.onCompositionStart());
    act(() => result.current.onChange("unfinished"));
    act(() => result.current.clear());
    act(() => result.current.onCompositionEnd("old final"));
    act(() => result.current.onChange("old final"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.value).toBe("");
    expect(commit).toHaveBeenCalledExactlyOnceWith("");
    act(() => result.current.onChange("next search"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.value).toBe("next search");
    expect(commit).toHaveBeenLastCalledWith("next search");
  });

  it.each([
    "clear",
    "history",
  ] as const)("accepts ordinary typing after %s even without compositionend", async (cancel) => {
    const commit = vi.fn();
    const { result, rerender } = renderHook(
      ({ value }) => useSearchInput(value, commit),
      { initialProps: { value: "original" } },
    );
    act(() => result.current.onCompositionStart());
    act(() => result.current.onChange("unfinished", { isComposing: true }));
    if (cancel === "clear") act(() => result.current.clear());
    else rerender({ value: "history" });
    act(() =>
      result.current.onChange("old composing input", { isComposing: true }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.value).toBe(cancel === "clear" ? "" : "history");
    expect(commit).not.toHaveBeenCalledWith("old composing input");
    act(() => result.current.onChange("next search", { isComposing: false }));
    act(() =>
      result.current.onChange("next search updated", { isComposing: false }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.value).toBe("next search updated");
    expect(commit).toHaveBeenLastCalledWith("next search updated");
    expect(commit).toHaveBeenCalledTimes(cancel === "clear" ? 2 : 1);
  });

  it.each([
    ["clear", "insertFromPaste"],
    ["history", "insertFromPaste"],
    ["clear", "insertText"],
    ["history", "insertText"],
  ] as const)("accepts same-value edits after %s with %s when the end has no trailing input", async (cancel, inputType) => {
    const commit = vi.fn();
    const { result, rerender } = renderHook(
      ({ value }) => useSearchInput(value, commit),
      { initialProps: { value: "original" } },
    );
    act(() => result.current.onCompositionStart());
    act(() => result.current.onChange("unfinished", { isComposing: true }));
    if (cancel === "clear") act(() => result.current.clear());
    else rerender({ value: "history" });
    act(() => result.current.onCompositionEnd("old final"));
    act(() =>
      result.current.onChange("old final", { isComposing: false, inputType }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.value).toBe("old final");
    expect(commit).toHaveBeenCalledExactlyOnceWith("old final");
  });

  it("returns the cleared display when clear and a late end share one batch", () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useSearchInput("original", commit));
    act(() => result.current.onCompositionStart());
    act(() => result.current.onChange("unfinished"));
    let display: string | undefined;
    act(() => {
      result.current.clear();
      display = result.current.onCompositionEnd("old final");
    });
    expect(display).toBe("");
    expect(result.current.value).toBe("");
  });

  it("cancels scheduled final text on external navigation or unmount", async () => {
    const commit = vi.fn();
    const { result, rerender, unmount } = renderHook(
      ({ value }) => useSearchInput(value, commit),
      { initialProps: { value: "original" } },
    );
    act(() => result.current.onCompositionStart());
    act(() => result.current.onCompositionEnd("final"));
    rerender({ value: "history" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(commit).not.toHaveBeenCalled();
    act(() => result.current.onChange("another"));
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(commit).not.toHaveBeenCalled();
  });
});

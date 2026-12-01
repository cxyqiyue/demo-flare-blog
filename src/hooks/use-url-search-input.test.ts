// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUrlSearchInput } from "./use-url-search-input";
beforeEach(() => vi.useFakeTimers()); afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("URL-owned search input", () => {
  it("debounces user typing once and cancels it when browser history changes the URL", async () => {
    const commit = vi.fn();
    const { result, rerender } = renderHook(({ value }) => useUrlSearchInput(value, commit), { initialProps: { value: "old" } });
    act(() => result.current[1]("new typing"));
    rerender({ value: "history" });
    expect(result.current[0]).toBe("history");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(commit).not.toHaveBeenCalled();
    act(() => result.current[1]("local"));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(commit).toHaveBeenCalledExactlyOnceWith("local");
  });
});

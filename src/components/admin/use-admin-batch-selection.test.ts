// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  runAdminBatch,
  useAdminBatchSelection,
} from "./use-admin-batch-selection";

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

describe("admin batch results", () => {
  it("distinguishes business errors, thrown errors, and successful results", async () => {
    const result = await runAdminBatch([1, 2, 3, 4, 5], (id) => {
      if (id === 2) return Promise.resolve({ error: "not found" });
      if (id === 3) return Promise.reject(new Error("network"));
      if (id === 4) throw new Error("synchronous failure");
      if (id === 5) return Promise.resolve({ error: "" });
      return Promise.resolve({});
    });
    expect(result).toEqual({ succeededIds: [1], failedIds: [2, 3, 4, 5] });
  });
});

describe("admin batch selection", () => {
  it("clears selection when page or filter changes, including a return to the old scope", () => {
    const { result, rerender } = renderHook(
      ({ scope, ids }) => useAdminBatchSelection(scope, ids),
      { initialProps: { scope: "pending:1", ids: [1, 2] } },
    );
    act(() => result.current.handleSelectAll());
    expect(result.current.allSelected).toBe(true);
    rerender({ scope: "pending:2", ids: [3, 4] });
    expect([...result.current.selectedIds]).toEqual([]);
    rerender({ scope: "pending:1", ids: [1, 2] });
    expect([...result.current.selectedIds]).toEqual([]);
    act(() => result.current.handleSelectOne(1));
    rerender({ scope: "published:1", ids: [1, 2] });
    expect([...result.current.selectedIds]).toEqual([]);
  });

  it("selects only visible IDs and prunes rows removed by a refresh", () => {
    const { result, rerender } = renderHook(
      ({ ids }) => useAdminBatchSelection("page:1", ids),
      { initialProps: { ids: [1, 2] } },
    );
    act(() => result.current.setSelectedIds(new Set([1, 99])));
    expect([...result.current.selectedIds]).toEqual([1]);
    expect(result.current.allSelected).toBe(false);
    act(() => result.current.handleSelectAll());
    expect([...result.current.selectedIds]).toEqual([1, 2]);
    rerender({ ids: [2, 3] });
    expect([...result.current.selectedIds]).toEqual([2]);
    expect(result.current.allSelected).toBe(false);
    rerender({ ids: [1, 2] });
    expect([...result.current.selectedIds]).toEqual([2]);
  });

  it("locks synchronously, ignores repeated actions, and retains only failed IDs", async () => {
    const request = deferred<{ error?: string }>();
    const action = vi.fn((id: number) =>
      id === 1 ? Promise.resolve({}) : request.promise,
    );
    const { result } = renderHook(() =>
      useAdminBatchSelection("page:1", [1, 2]),
    );
    act(() => result.current.handleSelectAll());
    let pending: ReturnType<typeof result.current.runSelectedBatch>;
    act(() => {
      pending = result.current.runSelectedBatch(action);
      expect(result.current.runSelectedBatch(action)).toBeUndefined();
      result.current.setSelectedIds(new Set());
    });
    expect(result.current.isBatchPending).toBe(true);
    expect([...result.current.selectedIds]).toEqual([1, 2]);
    await act(async () => {
      request.resolve({ error: "not found" });
      expect(await pending).toEqual({ succeededIds: [1], failedIds: [2] });
    });
    expect(action).toHaveBeenCalledTimes(2);
    expect(result.current.isBatchPending).toBe(false);
    expect([...result.current.selectedIds]).toEqual([2]);
  });

  it("does not inject an old batch result after navigating away and back", async () => {
    const request = deferred<{ error?: string }>();
    const { result, rerender } = renderHook(
      ({ scope }) => useAdminBatchSelection(scope, [1, 2]),
      { initialProps: { scope: "pending:1" } },
    );
    act(() => result.current.handleSelectAll());
    let pending: ReturnType<typeof result.current.runSelectedBatch>;
    act(() => {
      pending = result.current.runSelectedBatch(() => request.promise);
    });
    rerender({ scope: "pending:2" });
    rerender({ scope: "pending:1" });
    await act(async () => {
      request.resolve({ error: "failed" });
      await pending;
    });
    expect([...result.current.selectedIds]).toEqual([]);
    expect(result.current.isBatchPending).toBe(false);
  });

  it("does not start a batch without a visible selection", () => {
    const action = vi.fn();
    const { result } = renderHook(() => useAdminBatchSelection("page:1", [1]));
    expect(result.current.runSelectedBatch(action)).toBeUndefined();
    expect(action).not.toHaveBeenCalled();
  });
});

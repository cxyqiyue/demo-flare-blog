// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaProvider } from "@/features/media/media.schema";

const mocks = vi.hoisted(() => ({
  provider: "s3",
  deleteFiles: vi.fn(),
  deleteFolders: vi.fn(),
  deleteImage: vi.fn(),
  rename: vi.fn(),
  moveFile: vi.fn(),
  renameFolder: vi.fn(),
  moveFiles: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useInfiniteQuery: () => ({ data: undefined, isPending: false }),
  useQuery: () => ({ data: undefined }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({ provider: mocks.provider }),
}));
vi.mock("@/features/media/api/media.api", () => ({
  createExternalFolderFn: vi.fn(),
  createMediaFolderFn: vi.fn(),
  deleteExternalFilesFn: mocks.deleteFiles,
  deleteImageFn: mocks.deleteImage,
  deleteMediaFoldersFn: mocks.deleteFolders,
  getMediaDirectoryFn: vi.fn(),
  getMediaProvidersFn: vi.fn(),
  listExternalDirectoryFn: vi.fn(),
  moveMediaFileFn: mocks.moveFile,
  moveMediaFilesFn: mocks.moveFiles,
  renameMediaFolderFn: mocks.renameFolder,
  updateMediaNameFn: mocks.rename,
}));
vi.mock("@/features/media/queries", () => ({
  MEDIA_KEYS: { all: ["media"], dir: () => ["media", "directory"] },
  linkedMediaKeysQuery: () => ({}),
  totalMediaSizeQuery: {},
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, warning: mocks.warning, error: mocks.error },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (args?: { count: number }) =>
        `${String(key)}${args ? JSON.stringify(args) : ""}`,
    },
  ),
}));

import { useMediaLibrary } from "./use-media-library";

const providers: MediaProvider[] = ["s3", "webdav"].map((id) => ({
  id,
  name: id,
  type: id as "s3" | "webdav",
  canList: true,
  canDelete: true,
  canUpload: true,
  canCreateFolder: true,
}));

function setup() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return {
    ...renderHook(() => useMediaLibrary(providers), { wrapper }),
    invalidate,
  };
}

function partialFolderError() {
  return {
    data: null,
    error: {
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["failed/"],
      deletedFileKeys: ["done/one.png"],
      deletedFolderKeys: ["done/"],
      deletedFiles: 1,
      deletedFolders: 1,
      skippedFiles: 1,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.provider = "s3";
});
afterEach(cleanup);

describe("media deletion partial folder outcomes", () => {
  it("clears only successful folder keys from a folder-only error and warns about partial deletion", async () => {
    mocks.deleteFolders.mockResolvedValue(partialFolderError());
    const { result, invalidate } = setup();
    act(() => {
      result.current.toggleSelection("done/");
      result.current.toggleSelection("failed/");
    });
    act(() => result.current.confirmDelete(["done/", "failed/"]));

    await waitFor(() =>
      expect(mocks.warning).toHaveBeenCalledWith("media_toast_partial_delete", {
        description: 'media_toast_partial_delete_desc{"count":2}',
      }),
    );
    expect(mocks.deleteFolders).toHaveBeenCalledExactlyOnceWith({
      data: { keys: ["done/", "failed/"], providerId: "s3" },
    });
    expect(mocks.deleteFiles).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect([...result.current.selectedIds]).toEqual(["failed/"]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("combines exact file successes with folder-error successes without double-counting or clearing failures", async () => {
    mocks.deleteFiles.mockResolvedValue({
      deleted: 2,
      skipped: 1,
      deletedKeys: ["done/one.png", "direct.png"],
      skippedKeys: ["kept.png"],
      failedKeys: [],
    });
    mocks.deleteFolders.mockResolvedValue(partialFolderError());
    const { result, invalidate } = setup();
    const keys = ["direct.png", "kept.png", "done/one.png", "done/", "failed/"];
    act(() => {
      for (const key of keys) result.current.toggleSelection(key);
    });
    act(() => result.current.confirmDelete(keys));

    await waitFor(() =>
      expect(mocks.warning).toHaveBeenCalledWith("media_toast_partial_delete", {
        description: 'media_toast_partial_delete_desc{"count":3}',
      }),
    );
    expect(mocks.deleteFiles).toHaveBeenCalledExactlyOnceWith({
      data: {
        providerId: "s3",
        keys: ["direct.png", "kept.png", "done/one.png"],
      },
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect([...result.current.selectedIds]).toEqual(["kept.png", "failed/"]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("keeps selection and warns about failure when no work succeeded and the error has no outcome metadata", async () => {
    mocks.deleteFolders.mockResolvedValue({
      data: null,
      error: { reason: "S3_NOT_CONFIGURED" },
    });
    const { result, invalidate } = setup();
    act(() => result.current.toggleSelection("failed/"));
    act(() => result.current.confirmDelete(["failed/"]));

    await waitFor(() =>
      expect(mocks.warning).toHaveBeenCalledWith("media_toast_delete_fail", {
        description: "media_toast_delete_fail_desc",
      }),
    );
    expect(invalidate).not.toHaveBeenCalled();
    expect([...result.current.selectedIds]).toEqual(["failed/"]);
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

describe("committed media cleanup warnings", () => {
  it.each([
    "rename",
    "move",
    "folder rename",
  ] as const)("awaits refresh and warns without reporting an ordinary success for %s", async (operation) => {
    const outcome = {
      data: {
        success: true,
        key: "new/",
        cleanupError: "MEDIA_SOURCE_DELETE_FAILED",
      },
      error: null,
    };
    mocks.rename.mockResolvedValue(outcome);
    mocks.moveFile.mockResolvedValue(outcome);
    mocks.renameFolder.mockResolvedValue(outcome);
    const { result, invalidate } = setup();
    let finishRefresh!: () => void;
    invalidate.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishRefresh = resolve;
      }),
    );
    let settled = false;
    let mutation!: Promise<unknown>;
    act(() => {
      if (operation === "rename") {
        mutation = result.current.updateAsset.mutateAsync({
          data: { key: "old.png", name: "new.png" },
        });
      } else if (operation === "move") {
        mutation = result.current.moveFile.mutateAsync({
          key: "old.png",
          targetFolder: "new",
        });
      } else {
        mutation = result.current.renameFolder.mutateAsync({
          key: "old/",
          name: "new",
        });
      }
      void mutation.then(() => {
        settled = true;
      });
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(settled).toBe(false);
    expect(mocks.warning).not.toHaveBeenCalled();
    await act(async () => {
      finishRefresh();
      expect(await mutation).toEqual(outcome);
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect(mocks.warning).toHaveBeenCalledExactlyOnceWith(
      "media_toast_cleanup_warning",
      { description: "media_toast_cleanup_warning_desc" },
    );
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("refreshes and clears committed batch keys while showing only a cleanup warning", async () => {
    mocks.moveFiles.mockResolvedValue({
      moved: 2,
      skipped: 0,
      movedKeys: ["one.png", "two.png"],
      failedKeys: [],
      skippedKeys: [],
      error: "MEDIA_SOURCE_DELETE_FAILED",
    });
    const { result, invalidate } = setup();
    act(() => {
      for (const key of ["one.png", "two.png", "unsubmitted.png"])
        result.current.toggleSelection(key);
    });
    await act(async () => {
      await result.current.moveFiles.mutateAsync({
        keys: ["one.png", "two.png"],
        targetFolder: "target",
      });
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect([...result.current.selectedIds]).toEqual(["unsubmitted.png"]);
    expect(mocks.warning).toHaveBeenCalledExactlyOnceWith(
      "media_toast_cleanup_warning",
      { description: "media_toast_cleanup_warning_desc" },
    );
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it.each([
    ["MEDIA_SOURCE_DELETE_FAILED", true],
    ["MEDIA_IN_USE", false],
  ] as const)("retains failed, skipped and unsubmitted keys when the first reported error is %s", async (error, hasCleanupWarning) => {
    mocks.moveFiles.mockResolvedValue({
      moved: 1,
      skipped: 1,
      movedKeys: ["done.png"],
      failedKeys: ["failed.png"],
      skippedKeys: ["folder/"],
      error,
    });
    const { result, invalidate } = setup();
    act(() => {
      for (const key of [
        "done.png",
        "failed.png",
        "folder/",
        "unsubmitted.png",
      ])
        result.current.toggleSelection(key);
    });
    await act(async () => {
      await result.current.moveFiles.mutateAsync({
        keys: ["done.png", "failed.png", "folder/"],
        targetFolder: "target",
      });
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect([...result.current.selectedIds]).toEqual([
      "failed.png",
      "folder/",
      "unsubmitted.png",
    ]);
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      "media_toast_move_fail",
      { description: "media_toast_move_fail_desc" },
    );
    if (hasCleanupWarning) {
      expect(mocks.warning).toHaveBeenCalledExactlyOnceWith(
        "media_toast_cleanup_warning",
        { description: "media_toast_cleanup_warning_desc" },
      );
    } else {
      expect(mocks.warning).not.toHaveBeenCalled();
    }
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

describe("media rename and batch move outcomes", () => {
  it.each([
    "MEDIA_NOT_FOUND",
    "S3_RENAME_FAILED",
    "MEDIA_IN_USE",
  ])("does not report rename success for %s", async (reason) => {
    mocks.rename.mockResolvedValue({ data: null, error: { reason } });
    const { result, invalidate } = setup();
    await act(async () => {
      await result.current.updateAsset.mutateAsync({
        data: { key: "old.png", name: "new.png" },
      });
    });
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(mocks.rename).toHaveBeenCalledWith({
      data: { key: "old.png", name: "new.png", providerId: "s3" },
    });
  });

  it("refreshes successful rename metadata", async () => {
    mocks.rename.mockResolvedValue({ data: { success: true }, error: null });
    const { result, invalidate } = setup();
    await act(async () => {
      await result.current.updateAsset.mutateAsync({
        data: { key: "old.png", name: "new.png" },
      });
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect(mocks.success).toHaveBeenCalledOnce();
  });

  it("refreshes partial moves and retains exactly failed, skipped and unsubmitted selections", async () => {
    mocks.moveFiles.mockResolvedValue({
      moved: 1,
      skipped: 1,
      movedKeys: ["done.png"],
      failedKeys: ["failed.png"],
      skippedKeys: ["folder/"],
      error: "MEDIA_IN_USE",
    });
    const { result, invalidate } = setup();
    act(() => {
      for (const key of [
        "done.png",
        "failed.png",
        "folder/",
        "unsubmitted.png",
      ])
        result.current.toggleSelection(key);
    });
    await act(async () => {
      await result.current.moveFiles.mutateAsync({
        keys: ["done.png", "failed.png", "folder/"],
        targetFolder: "target",
      });
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect([...result.current.selectedIds]).toEqual([
      "failed.png",
      "folder/",
      "unsubmitted.png",
    ]);
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.success).not.toHaveBeenCalled();
    mocks.moveFiles.mockResolvedValue({
      moved: 1,
      skipped: 0,
      movedKeys: ["failed.png"],
      failedKeys: [],
      skippedKeys: [],
    });
    await act(async () => {
      await result.current.moveFiles.mutateAsync({
        keys: ["failed.png"],
        targetFolder: "target",
      });
    });
    expect([...result.current.selectedIds]).toEqual([
      "folder/",
      "unsubmitted.png",
    ]);
    expect(mocks.moveFiles.mock.calls[1][0].data.keys).toEqual(["failed.png"]);
  });

  it("keeps all selections and avoids invalidation when the first move fails", async () => {
    mocks.moveFiles.mockResolvedValue({
      moved: 0,
      skipped: 0,
      movedKeys: [],
      failedKeys: ["one.png", "two.png"],
      skippedKeys: [],
      error: "MOVE_FAILED",
    });
    const { result, invalidate } = setup();
    act(() => {
      result.current.toggleSelection("one.png");
      result.current.toggleSelection("two.png");
    });
    await act(async () => {
      await result.current.moveFiles.mutateAsync({
        keys: ["one.png", "two.png"],
        targetFolder: "target",
      });
    });
    expect(invalidate).not.toHaveBeenCalled();
    expect([...result.current.selectedIds]).toEqual(["one.png", "two.png"]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("retains skipped-only keys without claiming a successful move", async () => {
    mocks.moveFiles.mockResolvedValue({
      moved: 0,
      skipped: 1,
      movedKeys: [],
      failedKeys: [],
      skippedKeys: ["folder/"],
    });
    const { result, invalidate } = setup();
    act(() => result.current.toggleSelection("folder/"));
    await act(async () => {
      await result.current.moveFiles.mutateAsync({
        keys: ["folder/"],
        targetFolder: "target",
      });
    });
    expect(invalidate).not.toHaveBeenCalled();
    expect([...result.current.selectedIds]).toEqual(["folder/"]);
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

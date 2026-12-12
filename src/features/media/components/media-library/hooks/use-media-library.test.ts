// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaProvider } from "@/features/media/media.schema";

const mocks = vi.hoisted(() => ({
  provider: "s3",
  linkedKeys: [] as string[],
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
  useQuery: (options: { queryKey?: string[] }) => ({
    data: options.queryKey?.[1] === "linked" ? mocks.linkedKeys : undefined,
  }),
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
  linkedMediaKeysQuery: () => ({ queryKey: ["media", "linked"] }),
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

function setup(availableProviders = providers) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return {
    ...renderHook(() => useMediaLibrary(availableProviders), { wrapper }),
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
  mocks.linkedKeys = [];
});
afterEach(cleanup);

describe("confirmed preview deletion outcomes", () => {
  it.each([
    true,
    false,
    "reject",
  ] as const)("returns the actual %s result without opening a second confirmation", async (outcome) => {
    if (outcome === "reject")
      mocks.deleteFiles.mockRejectedValueOnce(new Error("offline"));
    else
      mocks.deleteFiles.mockResolvedValueOnce({
        deletedKeys: outcome ? ["photo.png"] : [],
        failedKeys: outcome ? [] : ["photo.png"],
        skipped: 0,
      });
    const { result } = setup();
    let deleted: boolean | undefined;
    await act(async () => {
      deleted = await result.current.deleteFromPreview("photo.png");
    });
    expect(deleted).toBe(outcome === true);
    expect(mocks.deleteFiles).toHaveBeenCalledExactlyOnceWith({
      data: { providerId: "s3", keys: ["photo.png"] },
    });
    expect(result.current.deleteTarget).toBeNull();
    if (outcome === "reject") expect(mocks.error).toHaveBeenCalled();
  });

  it("does not treat a resolved but skipped file as deleted", async () => {
    mocks.deleteFiles.mockResolvedValueOnce({
      deletedKeys: [],
      failedKeys: [],
      skipped: 1,
    });
    const { result } = setup();
    let deleted: boolean | undefined;
    await act(async () => {
      deleted = await result.current.deleteFromPreview("photo.png");
    });
    expect(deleted).toBe(false);
    expect(result.current.deleteTarget).toBeNull();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it.each([
    "linked R2 file",
    "provider without delete capability",
    "folder",
  ] as const)("does not send a preview deletion request for a %s", async (blocked) => {
    if (blocked === "linked R2 file") {
      mocks.provider = "r2";
      mocks.linkedKeys = ["photo.png"];
    }
    const availableProviders: MediaProvider[] = [
      ...providers.map((provider) => ({
        ...provider,
        canDelete: blocked !== "provider without delete capability",
      })),
      { ...providers[0], id: "r2", name: "R2", type: "r2" },
    ];
    const { result, invalidate } = setup(availableProviders);
    const key = blocked === "folder" ? "photos/" : "photo.png";
    let deleted: boolean | undefined;
    await act(async () => {
      deleted = await result.current.deleteFromPreview(key);
    });
    expect(deleted).toBe(false);
    expect(mocks.deleteImage).not.toHaveBeenCalled();
    expect(mocks.deleteFiles).not.toHaveBeenCalled();
    expect(mocks.deleteFolders).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(result.current.deleteTarget).toBeNull();
    expect(result.current.deletePreview).toBeNull();
    if (blocked === "linked R2 file") {
      expect(result.current.linkedMediaIds.has(key)).toBe(true);
      expect(mocks.warning).toHaveBeenCalledExactlyOnceWith(
        "media_toast_protected_delete",
        { description: 'media_toast_protected_delete_desc{"count":1}' },
      );
    }
  });

  it("clears the submitted batch confirmation and preview after deletion settles", async () => {
    let finish!: (value: {
      deletedKeys: string[];
      failedKeys: string[];
      skipped: number;
    }) => void;
    mocks.deleteFiles.mockReturnValueOnce(
      new Promise<{
        deletedKeys: string[];
        failedKeys: string[];
        skipped: number;
      }>((resolve) => {
        finish = resolve;
      }),
    );
    const { result } = setup();
    act(() => {
      result.current.toggleSelection("photo.png");
      result.current.requestDelete(["photo.png"]);
    });
    act(() => result.current.confirmDelete());
    await waitFor(() => expect(result.current.isDeleting).toBe(true));
    expect(result.current.deleteTarget).toEqual(["photo.png"]);
    expect(result.current.deletePreview).toEqual({ files: 1, folders: 0 });
    await act(async () => {
      finish({ deletedKeys: ["photo.png"], failedKeys: [], skipped: 0 });
    });
    await waitFor(() => expect(result.current.isDeleting).toBe(false));
    expect(result.current.deleteTarget).toBeNull();
    expect(result.current.deletePreview).toBeNull();
    expect([...result.current.selectedIds]).toEqual([]);
    expect(mocks.deleteFiles).toHaveBeenCalledExactlyOnceWith({
      data: { providerId: "s3", keys: ["photo.png"] },
    });
  });

  it.each([
    ["preview", true],
    ["preview", false],
    ["preview", "reject"],
    ["batch", true],
    ["batch", false],
    ["batch", "reject"],
  ] as const)("preserves a new provider's batch confirmation and selection after a late %s %s result", async (entry, outcome) => {
    let finish!: (value: {
      deletedKeys: string[];
      failedKeys: string[];
      skipped: number;
    }) => void;
    let reject!: (reason: Error) => void;
    mocks.deleteFiles.mockReturnValueOnce(
      new Promise<{
        deletedKeys: string[];
        failedKeys: string[];
        skipped: number;
      }>((resolve, fail) => {
        finish = resolve;
        reject = fail;
      }),
    );
    const { result, rerender } = setup();
    let previewDeletion: Promise<boolean> | undefined;
    if (entry === "preview") {
      act(() => {
        previewDeletion = result.current.deleteFromPreview("photo.png");
      });
    } else {
      act(() => result.current.requestDelete(["photo.png"]));
      act(() => result.current.confirmDelete());
    }
    await waitFor(() => expect(result.current.isDeleting).toBe(true));
    expect(mocks.deleteFiles).toHaveBeenCalledExactlyOnceWith({
      data: { providerId: "s3", keys: ["photo.png"] },
    });

    mocks.provider = "webdav";
    rerender();
    expect(result.current.currentProviderId).toBe("webdav");
    act(() => {
      result.current.toggleSelection("photo.png");
      result.current.toggleSelection("unsubmitted.png");
      result.current.requestDelete(["photo.png"]);
    });
    expect(result.current.deleteTarget).toEqual(["photo.png"]);
    expect(result.current.deletePreview).toEqual({ files: 1, folders: 0 });

    let deleted: boolean | undefined;
    await act(async () => {
      if (outcome === "reject") reject(new Error("provider A offline"));
      else {
        finish({
          deletedKeys: outcome ? ["photo.png"] : [],
          failedKeys: outcome ? [] : ["photo.png"],
          skipped: 0,
        });
      }
      if (previewDeletion) deleted = await previewDeletion;
    });
    await waitFor(() => expect(result.current.isDeleting).toBe(false));
    if (entry === "preview") expect(deleted).toBe(outcome === true);
    expect(result.current.deleteTarget).toEqual(["photo.png"]);
    expect(result.current.deletePreview).toEqual({ files: 1, folders: 0 });
    expect([...result.current.selectedIds]).toEqual([
      "photo.png",
      "unsubmitted.png",
    ]);
    expect(mocks.deleteFiles).toHaveBeenCalledOnce();
    expect(mocks.deleteImage).not.toHaveBeenCalled();
    expect(mocks.deleteFolders).not.toHaveBeenCalled();
  });
});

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

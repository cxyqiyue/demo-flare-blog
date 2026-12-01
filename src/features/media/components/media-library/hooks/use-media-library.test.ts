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
  moveMediaFileFn: vi.fn(),
  moveMediaFilesFn: vi.fn(),
  renameMediaFolderFn: vi.fn(),
  updateMediaNameFn: vi.fn(),
}));
vi.mock("@/features/media/queries", () => ({
  MEDIA_KEYS: { all: ["media"], dir: () => ["media", "directory"] },
  linkedMediaKeysQuery: () => ({}),
  totalMediaSizeQuery: {},
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, warning: mocks.warning },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, {
    get: (_, key) => (args?: { count: number }) =>
      `${String(key)}${args ? JSON.stringify(args) : ""}`,
  }),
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
  return { ...renderHook(() => useMediaLibrary(providers), { wrapper }), invalidate };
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

    await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith(
      "media_toast_partial_delete",
      { description: 'media_toast_partial_delete_desc{"count":2}' },
    ));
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
    act(() => { for (const key of keys) result.current.toggleSelection(key); });
    act(() => result.current.confirmDelete(keys));

    await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith(
      "media_toast_partial_delete",
      { description: 'media_toast_partial_delete_desc{"count":3}' },
    ));
    expect(mocks.deleteFiles).toHaveBeenCalledExactlyOnceWith({
      data: { providerId: "s3", keys: ["direct.png", "kept.png", "done/one.png"] },
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["media"] });
    expect([...result.current.selectedIds]).toEqual(["kept.png", "failed/"]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("keeps selection and warns about failure when no work succeeded and the error has no outcome metadata", async () => {
    mocks.deleteFolders.mockResolvedValue({ data: null, error: { reason: "S3_NOT_CONFIGURED" } });
    const { result, invalidate } = setup();
    act(() => result.current.toggleSelection("failed/"));
    act(() => result.current.confirmDelete(["failed/"]));

    await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith(
      "media_toast_delete_fail",
      { description: "media_toast_delete_fail_desc" },
    ));
    expect(invalidate).not.toHaveBeenCalled();
    expect([...result.current.selectedIds]).toEqual(["failed/"]);
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

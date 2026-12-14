// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaProvider } from "@/features/media/media.schema";
import type { MediaDirectoryFile } from "./types";

const mocks = vi.hoisted(() => ({
  library: vi.fn(),
  requestDelete: vi.fn(),
  confirmDelete: vi.fn(),
  deleteFromPreview: vi.fn(),
  refetch: vi.fn(),
  externalError: "",
  canDelete: true,
  canRename: true,
  canUpload: true,
  items: [] as MediaDirectoryFile[],
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: [] }) }));
vi.mock("@/features/media/queries", () => ({
  MEDIA_KEYS: { linkedPosts: (key: string) => ["linked", key] },
}));
vi.mock("@/features/media/api/media.api", () => ({
  getLinkedPostsFn: vi.fn(),
  getMediaDirectoryFn: vi.fn(),
  listExternalDirectoryFn: vi.fn(),
}));
vi.mock("./hooks", () => ({
  useMediaLibrary: mocks.library,
  useMediaProviders: () => ({ providers: [provider()] }),
  useMediaUpload: () => ({
    isOpen: false,
    setIsOpen: vi.fn(),
    queue: [],
    isDragging: false,
    handleDragOver: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDrop: vi.fn(),
    processFiles: vi.fn(),
    reset: vi.fn(),
    canUpload: mocks.canUpload,
  }),
}));
vi.mock("./components", async () => {
  const { FlareMediaList } = await import("./components/flare-media-list");
  const { ProviderSelector } = await import("./components/provider-selector");
  return {
    MediaTable: FlareMediaList,
    MediaGrid: FlareMediaList,
    ProviderSelector,
    MediaToolbar: () => null,
    UploadModal: () => null,
    FolderModal: () => null,
    MoveModal: () => null,
    MediaPreviewModal: (await import("./components/media-preview-modal"))
      .MediaPreviewModal,
  };
});

import { MediaLibrary } from "./index";

function provider(): MediaProvider {
  return {
    id: "s3",
    name: "S3",
    type: "s3",
    canList: true,
    canDelete: mocks.canDelete,
    canRename: mocks.canRename,
    canMove: false,
    canUpload: mocks.canUpload,
    canCreateFolder: true,
  };
}
const asset: MediaDirectoryFile = {
  key: "photo.png",
  fileName: "photo.png",
  url: "https://media.example.test/photo.png",
  mimeType: "image/png",
  sizeInBytes: 1000,
  width: null,
  height: null,
  createdAt: null,
  isLinked: false,
};
function useLibraryFixture() {
  const [deleteTarget, setDeleteTarget] = useState<string[] | null>(null);
  return {
    currentProviderId: "s3",
    currentProvider: provider(),
    setProvider: vi.fn(),
    isExternal: true,
    mediaItems: mocks.items,
    folders: [],
    currentFolder: "",
    setFolder: vi.fn(),
    breadcrumbs: [],
    view: "table",
    setView: vi.fn(),
    sortBy: "name",
    sortDir: "asc",
    setSort: vi.fn(),
    copyFormat: "url",
    setCopyFormat: vi.fn(),
    searchQuery: "",
    setSearchQuery: vi.fn(),
    unusedOnly: false,
    setUnusedOnly: vi.fn(),
    selectedIds: new Set<string>(),
    toggleSelection: vi.fn(),
    selectAll: vi.fn(),
    deleteTarget,
    deletePreview: deleteTarget
      ? { files: deleteTarget.length, folders: 0 }
      : null,
    isDeleting: false,
    requestDelete: (keys: string[]) => {
      mocks.requestDelete(keys);
      setDeleteTarget(keys);
      return keys;
    },
    confirmDelete: mocks.confirmDelete,
    deleteFromPreview: mocks.deleteFromPreview,
    cancelDelete: () => setDeleteTarget(null),
    loadMore: vi.fn(),
    hasMore: false,
    isLoadingMore: false,
    isPending: false,
    totalMediaSize: 1000,
    updateAsset: { mutateAsync: vi.fn() },
    moveFile: { mutateAsync: vi.fn() },
    moveFiles: { mutateAsync: vi.fn() },
    refetch: mocks.refetch,
    linkedMediaIds: new Set<string>(),
    createFolder: { isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() },
    renameFolder: { isPending: false, mutate: vi.fn() },
    externalError: mocks.externalError,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.externalError = "";
  mocks.canDelete = true;
  mocks.canRename = true;
  mocks.canUpload = true;
  mocks.items = [asset];
  mocks.library.mockImplementation(useLibraryFixture);
});
afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

describe("Flare media library integration", () => {
  it("requests a confirmation before deleting a file and supports cancel", () => {
    render(createElement(MediaLibrary));
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    expect(mocks.requestDelete).toHaveBeenCalledExactlyOnceWith([asset.key]);
    expect(mocks.confirmDelete).not.toHaveBeenCalled();
    let dialog = screen.getByRole("dialog", {
      name: "media_delete_confirm_title",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "common_cancel" }),
    );
    expect(mocks.confirmDelete).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    dialog = screen.getByRole("dialog", { name: "media_delete_confirm_title" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    expect(mocks.confirmDelete).toHaveBeenCalledOnce();
  });

  it("keeps preview deletion separate from the batch dialog until actual success", async () => {
    mocks.deleteFromPreview
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: /photo.png/ }));
    let preview = screen.getByRole("dialog", { name: asset.fileName });
    fireEvent.click(
      within(preview).getByRole("button", { name: "media_preview_btn_delete" }),
    );
    expect(mocks.deleteFromPreview).not.toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "common_cancel" }));
    preview = screen.getByRole("dialog", { name: asset.fileName });
    const deleteButton = within(preview).getByRole("button", {
      name: "media_preview_btn_delete",
    });
    expect(document.activeElement).toBe(deleteButton);
    fireEvent.click(deleteButton);
    fireEvent.click(
      screen.getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "media_toast_delete_fail",
      ),
    );
    expect(mocks.requestDelete).not.toHaveBeenCalled();
    expect(mocks.confirmDelete).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.deleteFromPreview).toHaveBeenNthCalledWith(1, asset.key);
    expect(mocks.deleteFromPreview).toHaveBeenNthCalledWith(2, asset.key);
  });

  it("shows a retryable error without an empty result and retains loaded files", () => {
    mocks.externalError = "provider offline";
    mocks.items = [];
    const view = render(createElement(MediaLibrary));
    expect(screen.getByRole("alert").textContent).toContain("provider offline");
    expect(screen.queryByText("media_grid_empty")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
    mocks.items = [asset];
    view.rerender(createElement(MediaLibrary));
    expect(screen.getByRole("alert").textContent).toContain("provider offline");
    expect(screen.getByRole("button", { name: /photo.png/ })).toBeTruthy();
  });

  it("honors provider upload/delete/rename capability gates", () => {
    mocks.canDelete = false;
    mocks.canRename = false;
    mocks.canUpload = false;
    render(createElement(MediaLibrary));
    expect(
      screen.queryByRole("button", { name: "media_preview_btn_delete" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "media_preview_btn_rename" }),
    ).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "media_upload_btn",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

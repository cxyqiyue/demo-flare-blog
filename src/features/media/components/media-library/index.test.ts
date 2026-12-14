// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaDirectoryFile, MediaFolder } from "./types";

const probe = vi.hoisted(() => ({
  theme: "default",
  selected: new Set<string>(),
  move: vi.fn(),
  rename: vi.fn(),
  moveOne: vi.fn(),
  renameFolder: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return probe.theme === "flare";
  },
  get isFuwari() {
    return probe.theme === "fuwari";
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/features/media/api/media.api", () => ({
  getMediaDirectoryFn: vi.fn(),
  listExternalDirectoryFn: vi.fn(),
}));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock("@/features/theme/themes/flare/components/admin/page", () => ({
  FlareAdminHeader: ({ actions }: { actions?: ReactNode }) =>
    createElement("header", null, actions),
}));
vi.mock("./hooks", () => ({
  useMediaProviders: () => ({ providers: [] }),
  useMediaUpload: () => ({ isOpen: false, queue: [], canUpload: false }),
  useMediaLibrary: () => ({
    currentProviderId: "r2",
    currentProvider: { canMove: true, canDelete: true, canCreateFolder: true },
    isExternal: false,
    mediaItems: [],
    folders: [],
    currentFolder: "",
    breadcrumbs: [],
    view: "grid",
    searchQuery: "",
    selectedIds: probe.selected,
    linkedMediaIds: new Set(),
    moveFiles: { mutateAsync: probe.move, isPending: false },
    createFolder: { isPending: false },
    renameFolder: { mutate: probe.renameFolder, isPending: false },
    updateAsset: { mutateAsync: probe.rename },
    moveFile: { mutateAsync: probe.moveOne },
  }),
}));
vi.mock("./components", () => ({
  ProviderSelector: () => null,
  FolderModal: ({
    isOpen,
    onSubmit,
  }: {
    isOpen: boolean;
    onSubmit: (name: string) => void;
  }) =>
    isOpen
      ? createElement(
          "div",
          { role: "dialog" },
          createElement(
            "button",
            { onClick: () => onSubmit("new") },
            "rename folder",
          ),
        )
      : null,
  MediaGrid: ({
    onPreview,
    onRenameFolder,
  }: {
    onPreview: (asset: MediaDirectoryFile) => void;
    onRenameFolder?: (folder: MediaFolder) => void;
  }) =>
    createElement(
      "div",
      null,
      createElement(
        "button",
        { onClick: () => onPreview(original) },
        "open preview",
      ),
      createElement(
        "button",
        { onClick: () => onRenameFolder?.({ key: "old/", name: "old" }) },
        "open folder rename",
      ),
    ),
  MediaTable: () => null,
  // Invoke the real parent's callbacks. The real preview's boolean/session
  // handling is independently exercised by media-preview-modal.test.ts.
  MediaPreviewModal: ({
    asset,
    onUpdateName,
    onMove,
    onClose,
  }: {
    asset: MediaDirectoryFile | null;
    onUpdateName?: (key: string, name: string) => Promise<boolean>;
    onMove?: (key: string, target: string) => Promise<boolean>;
    onClose: () => void;
  }) =>
    asset
      ? createElement(
          "div",
          { role: "dialog" },
          createElement(
            "button",
            {
              onClick: async () => {
                if (await onUpdateName?.(asset.key, "new.png")) onClose();
              },
            },
            "rename preview",
          ),
          createElement(
            "button",
            {
              onClick: async () => {
                if (await onMove?.(asset.key, "target")) onClose();
              },
            },
            "move preview",
          ),
        )
      : null,
  UploadModal: () => null,
  MediaToolbar: ({ onMove }: { onMove?: () => void }) =>
    createElement("button", { onClick: onMove }, "open move"),
  MoveModal: ({
    isOpen,
    onSubmit,
  }: {
    isOpen: boolean;
    onSubmit: (folder: string) => Promise<void>;
  }) =>
    isOpen
      ? createElement(
          "div",
          { role: "dialog" },
          createElement(
            "button",
            { onClick: () => void onSubmit("target") },
            "submit move",
          ),
        )
      : null,
}));

import { MediaLibrary } from "./index";

const original: MediaDirectoryFile = {
  key: "old.png",
  fileName: "old.png",
  url: "/images/old.png",
  mimeType: "image/png",
  sizeInBytes: 1,
  width: null,
  height: null,
  createdAt: null,
  isLinked: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  probe.selected = new Set(["done.png", "failed.png", "folder/"]);
});
afterEach(cleanup);

describe.each([
  "default",
  "flare",
  "fuwari",
])("%s media move caller", (theme) => {
  it.each([
    "rename",
    "move",
  ] as const)("closes the old preview after a committed %s with a cleanup warning", async (operation) => {
    probe.theme = theme;
    const outcome = {
      data: { success: true, cleanupError: "MEDIA_SOURCE_DELETE_FAILED" },
      error: null,
    };
    probe.rename.mockResolvedValue(outcome);
    probe.moveOne.mockResolvedValue(outcome);
    render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open preview" }));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: operation + " preview" }),
      );
    });
    if (operation === "rename") {
      expect(probe.rename).toHaveBeenCalledExactlyOnceWith({
        data: { key: "old.png", name: "new.png" },
      });
    } else {
      expect(probe.moveOne).toHaveBeenCalledExactlyOnceWith({
        key: "old.png",
        targetFolder: "target",
      });
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes the old folder rename session when its committed result has a cleanup warning", async () => {
    probe.theme = theme;
    probe.renameFolder.mockImplementation(
      (
        _payload,
        callbacks: {
          onSuccess?: (result: unknown) => void;
          onSettled: (result: unknown) => void;
        },
      ) => {
        const result = {
          data: { key: "new/", cleanupError: "MEDIA_SOURCE_DELETE_FAILED" },
          error: null,
        };
        callbacks.onSuccess?.(result);
        callbacks.onSettled(result);
      },
    );
    render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open folder rename" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "rename folder" }));
    });
    expect(probe.renameFolder).toHaveBeenCalledOnce();
    expect(probe.renameFolder.mock.calls[0][0]).toEqual({
      key: "old/",
      name: "new",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps a partially failed dialog open and retries only the remaining selection", async () => {
    probe.theme = theme;
    probe.move.mockResolvedValue({
      moved: 1,
      skipped: 0,
      movedKeys: ["done.png"],
      failedKeys: ["failed.png"],
      skippedKeys: [],
      error: "MEDIA_IN_USE",
    });
    const view = render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open move" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(probe.move).toHaveBeenCalledWith({
      keys: ["done.png", "failed.png"],
      targetFolder: "target",
    });
    expect(screen.queryByRole("dialog")).not.toBeNull();
    // The real hook's exact-key selection handling is covered in its own suite.
    // Here expose its settled selection to the real parent caller on retry.
    probe.selected = new Set(["failed.png", "folder/"]);
    view.rerender(createElement(MediaLibrary));
    probe.move.mockResolvedValue({
      moved: 1,
      skipped: 0,
      movedKeys: ["failed.png"],
      failedKeys: [],
      skippedKeys: [],
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(probe.move.mock.calls[1][0]).toEqual({
      keys: ["failed.png"],
      targetFolder: "target",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes a fully committed batch even when source cleanup needs attention", async () => {
    probe.theme = theme;
    probe.move.mockResolvedValue({
      moved: 2,
      skipped: 0,
      movedKeys: ["done.png", "failed.png"],
      failedKeys: [],
      skippedKeys: [],
      error: "MEDIA_SOURCE_DELETE_FAILED",
    });
    render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open move" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(probe.move).toHaveBeenCalledExactlyOnceWith({
      keys: ["done.png", "failed.png"],
      targetFolder: "target",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps a mixed cleanup-warning and failed batch open and retries only failed keys", async () => {
    probe.theme = theme;
    probe.move.mockResolvedValue({
      moved: 1,
      skipped: 0,
      movedKeys: ["done.png"],
      failedKeys: ["failed.png"],
      skippedKeys: [],
      error: "MEDIA_SOURCE_DELETE_FAILED",
    });
    const view = render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open move" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(screen.queryByRole("dialog")).not.toBeNull();
    // The real hook suite checks this exact selection reconciliation.
    probe.selected = new Set(["failed.png", "folder/"]);
    view.rerender(createElement(MediaLibrary));
    probe.move.mockResolvedValue({
      moved: 1,
      skipped: 0,
      movedKeys: ["failed.png"],
      failedKeys: [],
      skippedKeys: [],
      error: "MEDIA_SOURCE_DELETE_FAILED",
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(probe.move.mock.calls[1][0]).toEqual({
      keys: ["failed.png"],
      targetFolder: "target",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does not treat skipped or unreported attempted keys as committed cleanup-only results", async () => {
    probe.theme = theme;
    probe.move.mockResolvedValue({
      moved: 1,
      skipped: 1,
      movedKeys: ["done.png"],
      failedKeys: [],
      skippedKeys: ["failed.png"],
      error: "MEDIA_SOURCE_DELETE_FAILED",
    });
    render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open move" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(probe.move).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });

  it("keeps the dialog open after a transport error", async () => {
    probe.theme = theme;
    probe.move.mockRejectedValue(new Error("offline"));
    render(createElement(MediaLibrary));
    fireEvent.click(screen.getByRole("button", { name: "open move" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "submit move" }));
    });
    expect(probe.move).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });
});

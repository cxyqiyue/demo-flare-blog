// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deleteFolders: vi.fn(),
  deleteBookmarks: vi.fn(),
  deleteFolder: vi.fn(),
  deleteBookmark: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));
vi.mock("@/features/navigation/hooks/use-navigation", () => ({
  useAdminNavigation: () => mocks,
  useAdminNavigationData: () => ({
    isPending: false,
    data: {
      folders: [{ id: 1, name: "Folder A", sortOrder: 0, bookmarkCount: 1 }],
      bookmarks: [
        {
          id: 2,
          folderId: 1,
          name: "Bookmark A",
          url: "https://example.com",
          sortOrder: 0,
        },
      ],
      engines: [],
    },
  }),
}));
vi.mock("@/features/navigation/hooks/use-grid-pagination", () => ({
  NAV_CARD_GAP: 8,
  useGridPagination: () => ({ pageSize: 20, containerRef: { current: null } }),
}));
vi.mock("@/components/admin/admin-pagination", () => ({
  AdminPagination: () => null,
}));
vi.mock("@/features/navigation/components/admin/import-bookmark-modal", () => ({
  ImportBookmarkModal: () => null,
}));
vi.mock("@/features/navigation/components/admin/navigation-modals", () => ({
  BookmarkFormModal: () => null,
  FolderFormModal: () => null,
}));
vi.mock("@/features/navigation/components/favicon", () => ({
  getHostname: () => "example.com",
  useFaviconSource: () => ({ hasIcon: false }),
}));
vi.mock("@/features/navigation/components/masked-name", () => ({
  MaskedName: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/confirmation-modal", () => ({
  default: ({
    isOpen,
    onConfirm,
    onClose,
    isLoading,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
    onClose: () => void;
    isLoading?: boolean;
  }) =>
    isOpen
      ? createElement(
          "div",
          { role: "dialog" },
          createElement(
            "button",
            { disabled: isLoading, onClick: onConfirm },
            "Confirm",
          ),
          createElement(
            "button",
            { disabled: isLoading, onClick: onClose },
            "Cancel",
          ),
        )
      : null,
}));

import { BookmarkManager } from "./bookmark-manager";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  for (const key of [
    "deleteFolders",
    "deleteBookmarks",
    "deleteFolder",
    "deleteBookmark",
  ] as const)
    mocks[key].mockReset().mockResolvedValue({ data: {}, error: null });
});
const dialogButton = (name: string) =>
  screen.getByText(name, { selector: "button" }) as HTMLButtonElement;
const confirm = async () => {
  fireEvent.click(dialogButton("Confirm"));
  await act(async () => {
    await Promise.resolve();
  });
};
const selection = (name: string) =>
  screen.getByLabelText(`选择：${name}`) as HTMLInputElement;
const batchButton = () =>
  screen.getByText(/navigation_admin_batch_delete/, { selector: "button" });
const failureCases = ["reject", "domain error"] as const;

describe("bookmark deletion failure recovery", () => {
  describe.each(["folders", "bookmarks"] as const)("%s batch", (target) => {
    it.each(
      failureCases,
    )("retains selection, releases busy, allows cancel and retry after %s", async (failure) => {
      const action =
        target === "folders" ? mocks.deleteFolders : mocks.deleteBookmarks;
      const name = target === "folders" ? "Folder A" : "Bookmark A";
      const id = target === "folders" ? 1 : 2;
      let fail!: () => void;
      action.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            fail = () =>
              failure === "reject"
                ? reject(new Error("Offline"))
                : resolve({ data: null, error: { reason: "NOT_FOUND" } });
          }),
      );
      render(createElement(BookmarkManager));
      fireEvent.click(selection(name));
      fireEvent.click(batchButton());
      await confirm();
      expect(dialogButton("Confirm").disabled).toBe(true);
      expect(dialogButton("Cancel").disabled).toBe(true);
      await act(async () => {
        fail();
      });
      expect(dialogButton("Confirm").disabled).toBe(false);
      expect(dialogButton("Cancel").disabled).toBe(false);
      expect(selection(name).checked).toBe(true);
      expect(action).toHaveBeenCalledWith({ data: { ids: [id] } });
      expect(mocks.toast).toHaveBeenCalledTimes(failure === "reject" ? 1 : 0);
      fireEvent.click(dialogButton("Cancel"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(selection(name).checked).toBe(true);
      fireEvent.click(batchButton());
      await confirm();
      expect(action).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(selection(name).checked).toBe(false);
      expect(
        screen.queryByText(/navigation_admin_batch_delete/, {
          selector: "button",
        }),
      ).toBeNull();
    });
  });
  describe.each([
    "Folder A",
    "Bookmark A",
  ])("single deletion for %s", (name) => {
    it.each(
      failureCases,
    )("releases the spinner and preserves confirmation for retry after %s", async (failure) => {
      const action =
        name === "Folder A" ? mocks.deleteFolder : mocks.deleteBookmark;
      if (failure === "reject")
        action.mockRejectedValueOnce(new Error("Offline"));
      else
        action.mockResolvedValueOnce({
          data: null,
          error: { reason: "NOT_FOUND" },
        });
      render(createElement(BookmarkManager));
      fireEvent.click(
        screen.getByLabelText(`navigation_admin_delete：${name}`),
      );
      await confirm();
      expect(
        screen.getByLabelText(`navigation_admin_delete：${name}`),
      ).toBeTruthy();
      expect(dialogButton("Cancel").disabled).toBe(false);
      expect(mocks.toast).toHaveBeenCalledTimes(failure === "reject" ? 1 : 0);
      await confirm();
      expect(action).toHaveBeenCalledTimes(2);
      expect(action).toHaveBeenLastCalledWith({
        data: { id: name === "Folder A" ? 1 : 2 },
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});

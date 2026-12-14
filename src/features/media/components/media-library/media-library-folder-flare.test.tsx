// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  library: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("./hooks", () => ({
  useMediaLibrary: mocks.library,
  useMediaProviders: () => ({ providers: [provider] }),
  useMediaUpload: () => ({ isOpen: false, queue: [], canUpload: true }),
}));
vi.mock("./components", async () => ({
  FolderModal: (await import("./components/folder-modal")).FolderModal,
  MediaToolbar: (await import("./components/media-toolbar")).MediaToolbar,
  ProviderSelector: () => null,
  UploadModal: () => null,
  MoveModal: () => null,
  MediaPreviewModal: () => null,
  MediaGrid: () => null,
  MediaTable: (await import("./components/flare-media-list")).FlareMediaList,
}));

import { MediaLibrary } from "./index";

const provider = {
  id: "r2",
  name: "R2",
  type: "r2",
  canList: true,
  canCreateFolder: true,
  canUpload: true,
  canDelete: true,
};
const folder = { key: "saved/", name: "Saved folder" };
const clients: QueryClient[] = [];
function fixture() {
  const createFolder = useMutation({ mutationFn: mocks.create });
  const renameFolder = useMutation({ mutationFn: mocks.rename });
  const [view, setView] = useState<"grid" | "table">("table");
  return {
    currentProviderId: "r2",
    currentProvider: provider,
    setProvider: vi.fn(),
    isExternal: false,
    mediaItems: [],
    folders: [folder],
    currentFolder: "",
    setFolder: vi.fn(),
    breadcrumbs: [],
    view,
    setView,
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
    deleteTarget: null,
    deletePreview: null,
    isDeleting: false,
    requestDelete: vi.fn(),
    confirmDelete: vi.fn(),
    deleteFromPreview: vi.fn(),
    cancelDelete: vi.fn(),
    loadMore: vi.fn(),
    hasMore: false,
    isLoadingMore: false,
    isPending: false,
    totalMediaSize: 0,
    updateAsset: {},
    moveFile: {},
    moveFiles: {},
    refetch: vi.fn(),
    linkedMediaIds: new Set<string>(),
    createFolder,
    renameFolder,
    externalError: "",
  };
}
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MediaLibrary />
    </QueryClientProvider>,
  );
}
function deferred() {
  let resolve!: (value: {
    error?: string;
    data?: { key: string; name: string };
  }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{
    error?: string;
    data?: { key: string; name: string };
  }>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.library.mockImplementation(fixture);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("Flare folder failure recovery", () => {
  it.each([
    "create",
    "rename",
  ] as const)("retains the %s draft after a business error and retries successfully", async (mode) => {
    const operation = mode === "create" ? mocks.create : mocks.rename;
    operation
      .mockResolvedValueOnce({ error: "FOLDER_CONFLICT" })
      .mockResolvedValueOnce({
        data: { key: "draft/", name: "Unsaved folder" },
      });
    mount();
    fireEvent.click(
      screen.getByRole("button", {
        name:
          mode === "create"
            ? "media_new_folder_btn"
            : "media_folder_rename_btn",
      }),
    );
    const input = screen.getByRole("textbox", {
      name: "media_folder_name_placeholder",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Unsaved folder" } });
    const submitName =
      mode === "create" ? "media_folder_create_btn" : "media_folder_rename_btn";
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: submitName,
      }),
    );
    await waitFor(() => expect(operation).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBe(
        "false",
      ),
    );
    expect(input.value).toBe("Unsaved folder");
    expect(
      screen.getByRole("textbox", { name: "media_folder_name_placeholder" }),
    ).toBe(input);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: submitName,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(operation).toHaveBeenCalledTimes(2);
    expect(operation.mock.calls[1][0]).toEqual(
      mode === "create"
        ? { name: "Unsaved folder", parent: "" }
        : { key: folder.key, name: "Unsaved folder" },
    );
  });

  it.each([
    "create",
    "rename",
  ] as const)("blocks dismissal while %s is pending, then preserves a rejected draft", async (mode) => {
    const request = deferred();
    const operation = mode === "create" ? mocks.create : mocks.rename;
    operation.mockReturnValueOnce(request.promise);
    mount();
    fireEvent.click(
      screen.getByRole("button", {
        name:
          mode === "create"
            ? "media_new_folder_btn"
            : "media_folder_rename_btn",
      }),
    );
    const input = screen.getByRole("textbox", {
      name: "media_folder_name_placeholder",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Keep my folder" } });
    const submitName =
      mode === "create" ? "media_folder_create_btn" : "media_folder_rename_btn";
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: submitName,
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBe("true"),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.click(dialog.parentElement!);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "common_close" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "media_folder_btn_cancel" }),
    );
    fireEvent.submit(input.closest("form")!);
    expect(operation).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog")).toBe(dialog);
    request.reject(new Error("offline"));
    await waitFor(() =>
      expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBe(
        "false",
      ),
    );
    expect(input.value).toBe("Keep my folder");
    expect(input.disabled).toBe(false);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "media_folder_btn_cancel" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

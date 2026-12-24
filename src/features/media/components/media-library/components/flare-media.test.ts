// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaProvider } from "@/features/media/media.schema";
import type { MediaDirectoryFile } from "../types";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/features/media/utils/media.utils", () => ({
  getOptimizedImageUrl: (key: string) => `/images/${key}`,
}));

import { FlareMediaList } from "./flare-media-list";
import { ProviderSelector } from "./provider-selector";

const providerTypes = [
  "r2",
  "s3",
  "api-key",
  "telegram",
  "discord",
  "huggingface",
  "webdav",
] as const;
const providers: MediaProvider[] = providerTypes.map((type) => ({
  id: type,
  name: type,
  type,
  canList: type !== "telegram",
  canUpload: true,
  canDelete: type !== "telegram",
  canCreateFolder: type === "r2" || type === "s3" || type === "webdav",
}));
const asset: MediaDirectoryFile = {
  key: "folder/photo.png",
  fileName: "photo.png",
  url: "https://media.example.test/photo.png",
  mimeType: "image/png",
  sizeInBytes: 1000,
  width: null,
  height: null,
  createdAt: null,
  isLinked: true,
};

afterEach(cleanup);

describe("Flare media presentation", () => {
  it("keeps all provider types selectable including upload-only providers", () => {
    const select = vi.fn();
    const view = render(
      createElement(ProviderSelector, {
        providers,
        currentId: "r2",
        onSelect: select,
      }),
    );
    const chooser = screen.getByRole("combobox");
    fireEvent.click(chooser);
    const list = screen.getByRole("listbox");
    expect(within(list).getAllByRole("option")).toHaveLength(
      providerTypes.length,
    );
    expect(
      within(list).getByRole("option", { name: /telegram/ }).textContent,
    ).not.toContain("可浏览");
    fireEvent.keyDown(list, { key: "Escape" });
    // Rerender the controlled value just as the media library does after selection.
    for (const type of [...providerTypes.slice(1), providerTypes[0]]) {
      fireEvent.click(chooser);
      fireEvent.click(
        screen.getByRole("option", { name: new RegExp(`^${type} ·`) }),
      );
      expect(select).toHaveBeenLastCalledWith(type);
      expect(screen.queryByRole("listbox")).toBeNull();
      view.rerender(
        createElement(ProviderSelector, {
          providers,
          currentId: type,
          onSelect: select,
        }),
      );
      expect(chooser.textContent).toContain(type);
    }
  });

  it.each([
    "grid",
    "table",
  ] as const)("preserves selection, folder actions, external URLs and pagination in %s", (view) => {
    const onToggleSelect = vi.fn();
    const onPreview = vi.fn();
    const onOpenFolder = vi.fn();
    const onRenameFolder = vi.fn();
    const onDeleteFolder = vi.fn();
    const onRenameFile = vi.fn();
    const onDeleteFile = vi.fn();
    const onLoadMore = vi.fn();
    const folder = { key: "folder/", name: "folder" };
    const { container } = render(
      createElement(FlareMediaList, {
        view,
        media: [asset],
        folders: [folder],
        selectedIds: new Set([asset.key]),
        onToggleSelect,
        onPreview,
        onOpenFolder,
        onRenameFolder,
        onDeleteFolder,
        onRenameFile,
        onDeleteFile,
        hasMore: true,
        onLoadMore,
      }),
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(asset.url);
    expect(screen.getByText("media_grid_linked")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: asset.fileName }));
    expect(onToggleSelect).toHaveBeenCalledWith(asset.key);
    fireEvent.click(screen.getByRole("button", { name: /photo.png/ }));
    expect(onPreview).toHaveBeenCalledWith(asset);
    fireEvent.click(screen.getByRole("button", { name: "folder" }));
    expect(onOpenFolder).toHaveBeenCalledWith(folder.key);
    fireEvent.click(
      screen.getByRole("button", { name: "media_folder_rename_btn" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_folder_delete_btn" }),
    );
    expect(onRenameFolder).toHaveBeenCalledWith(folder);
    expect(onDeleteFolder).toHaveBeenCalledWith(folder);
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_rename" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    expect(onRenameFile).toHaveBeenCalledWith(asset);
    expect(onDeleteFile).toHaveBeenCalledWith(asset);
    fireEvent.click(screen.getByRole("button", { name: "media_load_more" }));
    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it("omits unsupported actions and locks pagination while loading", () => {
    const onLoadMore = vi.fn();
    render(
      createElement(FlareMediaList, {
        view: "table",
        media: [asset],
        folders: [],
        selectedIds: new Set<string>(),
        onToggleSelect: vi.fn(),
        onPreview: vi.fn(),
        onOpenFolder: vi.fn(),
        hasMore: true,
        isLoadingMore: true,
        onLoadMore,
      }),
    );
    expect(
      screen.queryByRole("button", { name: "media_preview_btn_rename" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "media_preview_btn_delete" }),
    ).toBeNull();
    const load = screen.getByRole("button", {
      name: "media_grid_loading",
    }) as HTMLButtonElement;
    expect(load.disabled).toBe(true);
    fireEvent.click(load);
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it.each([
    "grid",
    "table",
  ] as const)("recovers failed thumbnails without losing the preview action in %s", (mode) => {
    const onPreview = vi.fn();
    const props = {
      view: mode,
      media: [asset],
      folders: [],
      selectedIds: new Set<string>(),
      onToggleSelect: vi.fn(),
      onPreview,
      onOpenFolder: vi.fn(),
    };
    const view = render(createElement(FlareMediaList, props));
    const image = view.container.querySelector("img");
    expect(image?.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(image?.getAttribute("crossorigin")).toBeNull();
    fireEvent.error(image as HTMLImageElement);
    expect(view.container.querySelector("img")).toBeNull();
    expect(
      screen.getByRole("img", { name: "flare_image_load_failed" }),
    ).toBeTruthy();
    expect(view.container.querySelector("button button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /photo.png/ }));
    expect(onPreview).toHaveBeenCalledWith(asset);
    view.rerender(
      createElement(FlareMediaList, {
        ...props,
        media: [{ ...asset, url: "/images/replacement.png" }],
      }),
    );
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "/images/replacement.png",
    );
    expect(
      view.container.querySelector("img")?.getAttribute("referrerpolicy"),
    ).toBe("strict-origin-when-cross-origin");
  });

  it("offers an empty-state refresh action", () => {
    const onRefetch = vi.fn();
    render(
      createElement(FlareMediaList, {
        view: "grid",
        media: [],
        folders: [],
        selectedIds: new Set<string>(),
        onToggleSelect: vi.fn(),
        onPreview: vi.fn(),
        onOpenFolder: vi.fn(),
        onRefetch,
      }),
    );
    expect(screen.getByRole("status").textContent).toContain(
      "media_grid_empty",
    );
    fireEvent.click(screen.getByRole("button", { name: "media_grid_refresh" }));
    expect(onRefetch).toHaveBeenCalledOnce();
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const picker = vi.hoisted(() => ({
  setSearchQuery: vi.fn(),
  loadMore: vi.fn(),
  options: vi.fn(),
  viewerIdentity: "author",
  hostingEnabled: true,
  mediaItems: [] as Array<{
    key: string;
    fileName: string;
    url: string;
    mimeType: string;
    width: number;
    height: number;
  }>,
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  "@/features/image-hosting/hooks/use-article-image-hosting-config",
  () => ({
    useArticleImageHostingConfig: () => ({ enabled: picker.hostingEnabled }),
  }),
);
vi.mock("@/features/media/components/media-library/hooks", () => ({
  useMediaPicker: (options: { enabled: boolean }) => {
    picker.options(options);
    return {
      searchQuery: "",
      ...picker,
      hasMore: false,
      isLoadingMore: false,
      isPending: false,
    };
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import InsertModal, { type ModalType } from "./insert-modal";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
afterEach(() => {
  cleanup();
  picker.viewerIdentity = "author";
  picker.hostingEnabled = true;
  picker.mediaItems = [];
  picker.options.mockClear();
});
function selectFiles(files: File[]) {
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files },
  });
}
const image = (name: string) =>
  new File(["image"], name, { type: "image/png" });

describe("shared editor image upload sessions", () => {
  it("loads the media picker only for an open image modal without external hosting", () => {
    picker.hostingEnabled = false;
    const props = { onClose: vi.fn(), onSubmit: vi.fn() };
    const view = render(createElement(InsertModal, { ...props, type: null }));
    expect(picker.options).toHaveBeenLastCalledWith({ enabled: false });
    view.rerender(createElement(InsertModal, { ...props, type: "LINK" }));
    expect(picker.options).toHaveBeenLastCalledWith({ enabled: false });
    view.rerender(createElement(InsertModal, { ...props, type: "IMAGE" }));
    expect(picker.options).toHaveBeenLastCalledWith({ enabled: true });
    picker.hostingEnabled = true;
    view.rerender(createElement(InsertModal, { ...props, type: "IMAGE" }));
    expect(picker.options).toHaveBeenLastCalledWith({ enabled: false });
  });

  it("clears an old viewer's selected media URL when identity changes", () => {
    picker.hostingEnabled = false;
    picker.mediaItems = [
      {
        key: "private.png",
        fileName: "private.png",
        url: "/images/private.png",
        mimeType: "image/png",
        width: 10,
        height: 20,
      },
    ];
    const props = {
      type: "IMAGE" as const,
      onClose: vi.fn(),
      onSubmit: vi.fn(),
    };
    const view = render(createElement(InsertModal, props));
    fireEvent.click(view.baseElement.querySelector('img[alt="private.png"]')!);
    expect(
      view.baseElement.querySelector<HTMLInputElement>(
        'input[placeholder="https://..."]',
      )?.value,
    ).toBe("/images/private.png");
    picker.viewerIdentity = "other";
    picker.mediaItems = [];
    view.rerender(createElement(InsertModal, props));
    expect(
      view.baseElement.querySelector<HTMLInputElement>(
        'input[placeholder="https://..."]',
      )?.value,
    ).toBe("");
    expect(view.baseElement.querySelector('img[alt="private.png"]')).toBeNull();
  });
  it("inserts one successful image in the active open session", async () => {
    const response = deferred<string | null>();
    const onSubmit = vi.fn();
    render(
      createElement(InsertModal, {
        type: "IMAGE",
        onClose: vi.fn(),
        onSubmit,
        onFileUpload: () => response.promise,
      }),
    );
    selectFiles([image("one.png")]);
    await act(async () => response.resolve("/one.png"));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("/one.png");
  });

  it.each([
    "cancel",
    "switch",
    "reopen",
    "unmount",
  ])("ignores a single late upload after %s", async (action) => {
    const response = deferred<string | null>();
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    const onFileUpload = vi.fn(
      (_file: File, _progress?: (fraction: number) => void) => response.promise,
    );
    const modal = (type: ModalType, sessionId = 1) =>
      createElement(InsertModal, {
        type,
        sessionId,
        onClose,
        onSubmit,
        onFileUpload,
      });
    const view = render(modal("IMAGE"));
    selectFiles([image("old.png")]);
    if (action === "cancel") {
      fireEvent.click(view.baseElement.querySelector("button")!);
      expect(onClose).toHaveBeenCalledOnce();
    }
    if (action === "switch") view.rerender(modal("LINK"));
    if (action === "reopen") {
      view.rerender(modal(null));
      view.rerender(modal("IMAGE", 2));
    }
    if (action === "unmount") view.unmount();
    await act(async () => {
      onFileUpload.mock.calls[0][1]?.(0.8);
      response.resolve("/stale.png");
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("stops an abandoned batch without inserting results or starting its remaining files", async () => {
    const response = deferred<string | null>();
    const onSubmit = vi.fn();
    const onFilesUploaded = vi.fn();
    const onFileUpload = vi.fn(() => response.promise);
    const props = { onClose: vi.fn(), onSubmit, onFilesUploaded, onFileUpload };
    const view = render(
      createElement(InsertModal, { type: "IMAGE", ...props }),
    );
    selectFiles([image("one.png"), image("two.png")]);
    view.rerender(createElement(InsertModal, { type: "LINK", ...props }));
    await act(async () => response.resolve("/old-one.png"));
    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onFilesUploaded).not.toHaveBeenCalled();
  });

  it("keeps batch selection order and permits a new session before an old upload settles", async () => {
    const old = deferred<string | null>();
    const fresh = deferred<string | null>();
    const onFilesUploaded = vi.fn();
    const onSubmit = vi.fn();
    const onFileUpload = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise)
      .mockResolvedValueOnce("/second.png");
    const modal = (type: ModalType, sessionId: number) =>
      createElement(InsertModal, {
        type,
        sessionId,
        onClose: vi.fn(),
        onSubmit,
        onFilesUploaded,
        onFileUpload,
      });
    const view = render(modal("IMAGE", 1));
    selectFiles([image("old.png")]);
    view.rerender(modal(null, 1));
    view.rerender(modal("IMAGE", 2));
    selectFiles([image("fresh.png"), image("second.png")]);
    await act(async () => old.resolve("/old.png"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onFilesUploaded).not.toHaveBeenCalled();
    await act(async () => fresh.resolve("/fresh.png"));
    expect(onFilesUploaded).toHaveBeenCalledExactlyOnceWith([
      { url: "/fresh.png" },
      { url: "/second.png" },
    ]);
  });

  it("allows retry after an upload returns failure", async () => {
    const onSubmit = vi.fn();
    const onFileUpload = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("/retry.png");
    render(
      createElement(InsertModal, {
        type: "IMAGE",
        onClose: vi.fn(),
        onSubmit,
        onFileUpload,
      }),
    );
    await act(async () => selectFiles([image("failed.png")]));
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => selectFiles([image("retry.png")]));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("/retry.png");
  });
});

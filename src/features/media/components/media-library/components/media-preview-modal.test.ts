// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaDirectoryFile } from "../types";

const theme = vi.hoisted(() => ({ name: "flare" }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return theme.name === "flare";
  },
  get isFuwari() {
    return theme.name === "fuwari";
  },
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: [] }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("@/features/media/api/media.api", () => ({
  getLinkedPostsFn: vi.fn(),
}));
vi.mock("@/features/media/queries", () => ({
  MEDIA_KEYS: { linkedPosts: (key: string) => ["linked", key] },
}));
vi.mock("@/hooks/use-delay-unmount", () => ({
  useDelayUnmount: (open: boolean) => open,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { MediaPreviewModal } from "./media-preview-modal";

const original: MediaDirectoryFile = {
  key: "old.png",
  fileName: "old.png",
  url: "/images/old.png",
  mimeType: "image/png",
  sizeInBytes: 1,
  width: 1,
  height: 1,
  createdAt: null,
  isLinked: false,
};
afterEach(cleanup);
function editName() {
  fireEvent.click(
    screen.getByRole("button", { name: "media_preview_btn_rename" }),
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "renamed.png" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
}

describe("Flare image preview recovery", () => {
  it("keeps external images private and retries failures before resetting on source changes", () => {
    theme.name = "flare";
    const onClose = vi.fn();
    const external = { ...original, url: "https://foreign.test/old.png" };
    const view = render(
      createElement(MediaPreviewModal, { asset: external, onClose }),
    );
    const image = screen.getByRole("img", { name: original.fileName });
    expect(image.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(image.getAttribute("crossorigin")).toBeNull();
    fireEvent.error(image);
    expect(screen.getByRole("status").textContent).toBe(
      "flare_image_load_failed",
    );
    expect(view.container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(
      screen.getByRole("img", { name: original.fileName }).getAttribute("src"),
    ).toBe(external.url);
    fireEvent.error(screen.getByRole("img", { name: original.fileName }));
    view.rerender(
      createElement(MediaPreviewModal, {
        asset: { ...original, url: "/images/new.png" },
        onClose,
      }),
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen
        .getByRole("img", { name: original.fileName })
        .getAttribute("referrerpolicy"),
    ).toBe("strict-origin-when-cross-origin");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Flare preview deletion confirmation", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does no work before confirmation and lets cancel return to the preview", () => {
    theme.name = "flare";
    const nativeConfirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const onDelete = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();
    render(
      createElement(MediaPreviewModal, { asset: original, onClose, onDelete }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    expect(onDelete).not.toHaveBeenCalled();
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(screen.getByText("media_delete_confirm_title")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "common_cancel" }));
    expect(screen.getByRole("img", { name: original.fileName })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
    "reject",
  ] as const)("waits for the actual %s deletion result", async (outcome) => {
    theme.name = "flare";
    let finish!: (value: boolean) => void;
    let reject!: (error: Error) => void;
    const pending = new Promise<boolean>((yes, no) => {
      finish = yes;
      reject = no;
    });
    const onDelete = vi.fn(() => pending);
    const onClose = vi.fn();
    render(
      createElement(MediaPreviewModal, { asset: original, onClose, onDelete }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(original.key);
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (
        screen.getByRole("button", {
          name: "common_cancel",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    expect(onDelete).toHaveBeenCalledOnce();
    await act(async () => {
      if (outcome === "reject") reject(new Error("offline"));
      else finish(outcome);
      await pending.catch(() => {});
    });
    if (outcome === true) expect(onClose).toHaveBeenCalledOnce();
    else {
      expect(onClose).not.toHaveBeenCalled();
      expect(
        screen
          .getByRole("button", { name: "media_delete_confirm_btn" })
          .hasAttribute("disabled"),
      ).toBe(false);
    }
  });

  it.each([
    "Escape",
    "overlay",
    "close button",
  ] as const)("ignores %s on the real dialog while deletion is pending", async (dismissal) => {
    theme.name = "flare";
    let finish!: (value: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const onDelete = vi.fn(() => pending);
    const onClose = vi.fn();
    render(
      createElement(MediaPreviewModal, { asset: original, onClose, onDelete }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "media_delete_confirm_title",
    });
    const dismiss = () => {
      if (dismissal === "Escape") fireEvent.keyDown(dialog, { key: "Escape" });
      else if (dismissal === "overlay") {
        expect(dialog.parentElement).not.toBeNull();
        fireEvent.click(dialog.parentElement!);
      } else
        fireEvent.click(screen.getByRole("button", { name: "common_close" }));
    };
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    expect(
      (
        screen.getByRole("button", {
          name: "common_close",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    dismiss();
    expect(onClose).not.toHaveBeenCalled();
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(original.key);
    expect(
      screen.getByRole("dialog", { name: "media_delete_confirm_title" }),
    ).toBe(dialog);

    await act(async () => {
      finish(false);
      await pending;
    });
    expect(dialog.getAttribute("aria-busy")).toBe("false");
    dismiss();
    expect(screen.getByRole("dialog", { name: original.fileName })).toBe(
      dialog,
    );
    expect(screen.getByRole("img", { name: original.fileName })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ignores a late successful deletion after changing the preview", async () => {
    theme.name = "flare";
    let finish!: (value: boolean) => void;
    const pending = new Promise<boolean>((yes) => {
      finish = yes;
    });
    const onDelete = vi.fn(() => pending);
    const onClose = vi.fn();
    const view = render(
      createElement(MediaPreviewModal, { asset: original, onClose, onDelete }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_preview_btn_delete" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "media_delete_confirm_btn" }),
    );
    view.rerender(
      createElement(MediaPreviewModal, {
        asset: {
          ...original,
          key: "next.png",
          fileName: "next.png",
          url: "/images/next.png",
        },
        onClose,
        onDelete,
      }),
    );
    await act(async () => {
      finish(true);
      await pending;
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("img", { name: "next.png" })).toBeTruthy();
  });
});

describe.each([
  "default",
  "flare",
  "fuwari",
])("%s media preview result", (name) => {
  it("keeps the original identity and editable draft on business failure", async () => {
    theme.name = name;
    const onClose = vi.fn();
    const onUpdateName = vi.fn().mockResolvedValue(false);
    render(
      createElement(MediaPreviewModal, {
        asset: original,
        onClose,
        onUpdateName,
      }),
    );
    editName();
    await waitFor(() =>
      expect(onUpdateName).toHaveBeenCalledWith("old.png", "renamed.png"),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      "renamed.png",
    );
    expect(screen.getByRole("img").getAttribute("src")).toBe("/images/old.png");
  });

  it("closes the old identity only after successful rename", async () => {
    theme.name = name;
    const closed = vi.fn();
    const onUpdateName = vi.fn().mockResolvedValue(true);
    function Harness() {
      const [asset, setAsset] = useState<MediaDirectoryFile | null>(original);
      return createElement(MediaPreviewModal, {
        asset,
        onUpdateName,
        onClose: () => {
          closed();
          setAsset(null);
        },
      });
    }
    render(createElement(Harness));
    editName();
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not let a late rename close a different preview session", async () => {
    theme.name = name;
    let resolve!: (value: boolean) => void;
    const pending = new Promise<boolean>((yes) => {
      resolve = yes;
    });
    const onClose = vi.fn();
    const onUpdateName = vi.fn(() => pending);
    const view = render(
      createElement(MediaPreviewModal, {
        asset: original,
        onClose,
        onUpdateName,
      }),
    );
    editName();
    const next = {
      ...original,
      key: "next.png",
      fileName: "next.png",
      url: "/images/next.png",
    };
    view.rerender(
      createElement(MediaPreviewModal, { asset: next, onClose, onUpdateName }),
    );
    await act(async () => {
      resolve(true);
      await pending;
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "/images/next.png",
    );
  });
});

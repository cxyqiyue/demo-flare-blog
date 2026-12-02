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
vi.mock("@/components/ui/flare-dialog", () => ({
  FlareDialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? createElement("div", { role: "dialog" }, children) : null,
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

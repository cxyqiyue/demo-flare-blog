// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ModalProps = {
  type: "LINK" | "IMAGE" | null;
  onClose: () => void;
  onSubmit: (url: string) => void;
  onFilesUploaded: (images: Array<{ url: string }>) => void;
};
const state = vi.hoisted(() => {
  const chain = {
    focus: vi.fn(),
    setImage: vi.fn(),
    run: vi.fn(),
    extendMarkRange: vi.fn(),
    setLink: vi.fn(),
    unsetLink: vi.fn(),
  };
  const editor = {
    chain: vi.fn(() => chain),
    getAttributes: vi.fn(() => ({ href: "" })),
    isDestroyed: false,
  };
  return { chain, editor, modal: null as ModalProps | null };
});
vi.mock("@tiptap/react", () => ({
  useEditor: (options: {
    onCreate: (event: { editor: typeof state.editor }) => void;
  }) => {
    options.onCreate({ editor: state.editor });
    return state.editor;
  },
  EditorContent: () => null,
}));
vi.mock("./ui/editor-toolbar", async () => {
  const { createElement: element } = await import("react");
  return {
    default: ({
      onImageClick,
      onLinkClick,
    }: {
      onImageClick: () => void;
      onLinkClick: () => void;
    }) =>
      element(
        "div",
        null,
        element("button", { onClick: onImageClick }, "image"),
        element("button", { onClick: onLinkClick }, "link"),
      ),
  };
});
vi.mock("./ui/table-bubble-menu", () => ({ TableBubbleMenu: () => null }));
vi.mock("./ui/formula-modal", () => ({ FormulaModal: () => null }));
vi.mock("./ui/insert-modal", () => ({
  default: (props: ModalProps) => {
    state.modal = props;
    return null;
  },
}));
vi.mock("@/features/image-hosting/utils/upload-editor-image", () => ({
  uploadEditorImage: vi.fn(),
}));
vi.mock("@/lib/markdown/markdown-paste-handler", () => ({
  createMarkdownPasteHandler: () => vi.fn(),
}));
vi.mock("@/lib/errors/error-handler", () => ({ handleServerError: vi.fn() }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { Editor } from "./index";

beforeEach(() => {
  vi.clearAllMocks();
  state.editor.isDestroyed = false;
  for (const fn of [
    state.chain.focus,
    state.chain.setImage,
    state.chain.extendMarkRange,
    state.chain.setLink,
    state.chain.unsetLink,
  ])
    fn.mockReturnValue(state.chain);
});
afterEach(cleanup);

describe("real Editor insert caller guards", () => {
  it.each([
    "single",
    "batch",
  ])("does not let an old %s callback insert or close a reopened modal", async (kind) => {
    render(createElement(Editor, { extensions: [] }));
    fireEvent.click(screen.getByText("image"));
    const old = state.modal!;
    act(() => old.onClose());
    fireEvent.click(screen.getByText("image"));
    const current = state.modal!;
    await act(async () => {
      await Promise.resolve();
      if (kind === "single") old.onSubmit("/stale.png");
      else old.onFilesUploaded([{ url: "/stale.png" }]);
    });
    expect(state.chain.setImage).not.toHaveBeenCalled();
    expect(state.modal!.type).toBe("IMAGE");
    act(() => current.onSubmit("/current.png"));
    expect(state.chain.setImage).toHaveBeenCalledExactlyOnceWith({
      src: "/current.png",
    });
    expect(state.modal!.type).toBeNull();
  });

  it("ignores an image callback after switching to link mode", () => {
    render(createElement(Editor, { extensions: [] }));
    fireEvent.click(screen.getByText("image"));
    const old = state.modal!;
    fireEvent.click(screen.getByText("link"));
    act(() => old.onFilesUploaded([{ url: "/old.png" }]));
    expect(state.chain.setImage).not.toHaveBeenCalled();
    expect(state.modal!.type).toBe("LINK");
  });

  it.each([
    "single",
    "batch",
  ])("rejects an old %s callback after the editor becomes read-only", (kind) => {
    const view = render(createElement(Editor, { extensions: [] }));
    fireEvent.click(screen.getByText("image"));
    const old = state.modal!;
    view.rerender(createElement(Editor, { extensions: [], editable: false }));
    act(() => {
      if (kind === "single") old.onSubmit("/old.png");
      else old.onFilesUploaded([{ url: "/old.png" }]);
    });
    expect(state.chain.setImage).not.toHaveBeenCalled();
  });

  it.each([
    "destroy",
    "unmount",
  ])("rejects a callback after editor %s", (action) => {
    const view = render(createElement(Editor, { extensions: [] }));
    fireEvent.click(screen.getByText("image"));
    const old = state.modal!;
    if (action === "destroy") state.editor.isDestroyed = true;
    else view.unmount();
    act(() => old.onSubmit("/late.png"));
    expect(state.chain.setImage).not.toHaveBeenCalled();
  });
});

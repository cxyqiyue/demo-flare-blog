// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  theme: "flare",
  hosting: false,
  viewer: "author",
  setSearchQuery: vi.fn(),
  loadMore: vi.fn(),
  media: [
    {
      key: "photo.png",
      fileName: "photo.png",
      url: "/images/photo.png",
      mimeType: "image/png",
      width: 40,
      height: 80,
    },
  ],
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return state.theme === "flare";
  },
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  "@/features/image-hosting/hooks/use-article-image-hosting-config",
  () => ({
    useArticleImageHostingConfig: () => ({ enabled: state.hosting }),
  }),
);
vi.mock("@/features/media/components/media-library/hooks", () => ({
  useMediaPicker: () => ({
    mediaItems: state.media,
    viewerIdentity: state.viewer,
    searchQuery: "",
    setSearchQuery: state.setSearchQuery,
    loadMore: state.loadMore,
    hasMore: false,
    isLoadingMore: false,
    isPending: false,
  }),
}));
vi.mock("@tiptap/react", () => ({
  useEditorState: ({
    editor,
    selector,
  }: {
    editor: Editor | null;
    selector: (context: { editor: Editor | null }) => unknown;
  }) => selector({ editor }),
}));
vi.mock("@tiptap/react/menus", () => ({
  BubbleMenu: ({
    children,
    className,
    editor,
    shouldShow,
  }: {
    children: ReactNode;
    className: string;
    editor: Editor;
    shouldShow: (context: { editor: Editor }) => boolean;
  }) =>
    shouldShow({ editor })
      ? createPortal(<div className={className}>{children}</div>, document.body)
      : null,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import EditorToolbar from "./editor-toolbar";
import InsertModal from "./insert-modal";
import { TableBubbleMenu } from "./table-bubble-menu";

afterEach(() => {
  cleanup();
  state.theme = "flare";
  state.hosting = false;
  state.viewer = "author";
  vi.clearAllMocks();
});

describe("Flare insert portal", () => {
  it("uses a reading heading and monospace URL while preserving Enter-to-remove and focus return", () => {
    const onSubmit = vi.fn();
    function Caller() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open link
          </button>
          <InsertModal
            type={open ? "LINK" : null}
            initialUrl="https://example.com"
            onClose={() => setOpen(false)}
            onSubmit={(url) => {
              onSubmit(url);
              setOpen(false);
            }}
          />
        </>
      );
    }
    render(<Caller />);
    const opener = screen.getByRole("button", { name: "Open link" });
    opener.focus();
    fireEvent.click(opener);
    const title = screen.getByRole("heading", {
      name: "editor_insert_link_title",
      level: 2,
    });
    expect(title.classList.contains("font-mono")).toBe(false);
    expect(screen.queryByText("COMMAND")).toBeNull();
    const url = screen.getByRole("textbox", {
      name: "editor_insert_target_url",
    });
    expect(document.activeElement).toBe(url);
    expect(url.classList.contains("font-mono")).toBe(true);
    fireEvent.change(url, { target: { value: "" } });
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "editor_insert_remove",
      }).disabled,
    ).toBe(false);
    fireEvent.keyDown(url, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps media selection dimensions, ordinary search typography, and viewer reset", () => {
    const onSubmit = vi.fn();
    const options = { type: "IMAGE" as const, onClose: vi.fn(), onSubmit };
    const view = render(<InsertModal {...options} />);
    const search = screen.getByRole("textbox", {
      name: "editor_insert_search_placeholder",
    });
    expect(search.classList.contains("font-mono")).toBe(false);
    fireEvent.change(search, { target: { value: "photo" } });
    expect(state.setSearchQuery).toHaveBeenLastCalledWith("photo");
    fireEvent.click(screen.getByRole("button", { name: "photo.png" }));
    fireEvent.click(
      screen.getByRole("button", { name: "editor_insert_confirm" }),
    );
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("/images/photo.png", {
      width: 40,
      height: 80,
    });
    state.viewer = "other";
    view.rerender(<InsertModal {...options} />);
    expect(
      screen.getByRole<HTMLInputElement>("textbox", {
        name: "editor_insert_external_link",
      }).value,
    ).toBe("");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "editor_insert_confirm",
      }).disabled,
    ).toBe(true);
  });

  it("preserves upload batch order and rejects a late upload after closing", async () => {
    state.hosting = true;
    const onSubmit = vi.fn();
    const onFilesUploaded = vi.fn();
    let finishLate!: (url: string) => void;
    const onFileUpload = vi
      .fn()
      .mockResolvedValueOnce("/first.png")
      .mockResolvedValueOnce("/second.png")
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finishLate = resolve;
          }),
      );
    const options = {
      type: "IMAGE" as const,
      onClose: vi.fn(),
      onSubmit,
      onFilesUploaded,
      onFileUpload,
    };
    const view = render(<InsertModal {...options} />);
    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const first = new File(["a"], "first.png", { type: "image/png" });
    const second = new File(["b"], "second.png", { type: "image/png" });
    await act(async () =>
      fireEvent.change(fileInput, { target: { files: [first, second] } }),
    );
    expect(onFileUpload.mock.calls.map(([file]) => file)).toEqual([
      first,
      second,
    ]);
    expect(onFilesUploaded).toHaveBeenCalledExactlyOnceWith([
      { url: "/first.png" },
      { url: "/second.png" },
    ]);
    fireEvent.change(fileInput, { target: { files: [first] } });
    fireEvent.click(screen.getByRole("button", { name: "common_close" }));
    await act(async () => finishLate("/late.png"));
    expect(options.onClose).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onFilesUploaded).toHaveBeenCalledOnce();
    view.rerender(<InsertModal {...options} type={null} />);
  });

  it.each([
    "default",
    "fuwari",
  ])("preserves %s command title and bracketed actions", (theme) => {
    state.theme = theme;
    render(<InsertModal type="LINK" onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText("COMMAND")).toBeTruthy();
    const title = screen.getByText("editor_insert_link_title");
    expect(title.tagName).toBe("SPAN");
    expect(title.classList.contains("font-mono")).toBe(true);
    expect(
      screen.getByRole("button", { name: "[ editor_insert_cancel ]" }),
    ).toBeTruthy();
  });
});

function editorFixture() {
  const commands: string[] = [];
  const chain: Record<string, () => unknown> = {};
  for (const name of [
    "focus",
    "toggleBold",
    "toggleHeading",
    "insertTable",
    "undo",
    "redo",
    "addColumnBefore",
    "toggleHeaderRow",
    "deleteTable",
  ]) {
    chain[name] = () => {
      commands.push(name);
      return chain;
    };
  }
  chain.run = () => {
    commands.push("run");
    return true;
  };
  const editor = {
    chain: () => chain,
    isActive: (name: string) => ["bold", "table", "tableHeader"].includes(name),
    can: () => ({ toggleHeaderRow: () => false }),
  } as unknown as Editor;
  return { editor, commands };
}

describe("Flare editor toolbar controls", () => {
  it("retains active state, formatting commands, and modal callbacks", () => {
    const { editor, commands } = editorFixture();
    const onLinkClick = vi.fn();
    const onImageClick = vi.fn();
    const onFormulaInlineClick = vi.fn();
    const onFormulaBlockClick = vi.fn();
    render(
      <EditorToolbar
        editor={editor}
        onLinkClick={onLinkClick}
        onImageClick={onImageClick}
        onFormulaInlineClick={onFormulaInlineClick}
        onFormulaBlockClick={onFormulaBlockClick}
      />,
    );
    const bold = screen.getByRole("button", { name: "editor_toolbar_bold" });
    expect(bold.getAttribute("aria-pressed")).toBe("true");
    expect(bold.classList.contains("h-11")).toBe(true);
    fireEvent.click(bold);
    expect(commands).toEqual(["focus", "toggleBold", "run"]);
    for (const name of ["link", "image", "formula_inline", "formula_block"])
      fireEvent.click(
        screen.getByRole("button", { name: `editor_toolbar_${name}` }),
      );
    for (const callback of [
      onLinkClick,
      onImageClick,
      onFormulaInlineClick,
      onFormulaBlockClick,
    ])
      expect(callback).toHaveBeenCalledOnce();
  });

  it("renders named table portal controls and preserves disabled and destructive commands", () => {
    const { editor, commands } = editorFixture();
    render(<TableBubbleMenu editor={editor} />);
    const add = screen.getByRole("button", {
      name: "editor_table_add_col_before",
    });
    expect(add.classList.contains("h-11")).toBe(true);
    fireEvent.click(add);
    const disabled = screen.getByRole<HTMLButtonElement>("button", {
      name: "editor_table_toggle_header_row",
    });
    expect(disabled.disabled).toBe(true);
    fireEvent.click(disabled);
    fireEvent.click(
      screen.getByRole("button", { name: "editor_table_delete_table" }),
    );
    expect(commands).toEqual([
      "focus",
      "addColumnBefore",
      "run",
      "focus",
      "deleteTable",
      "run",
    ]);
    expect(
      screen
        .getByRole("button", { name: "editor_table_toggle_header_col" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

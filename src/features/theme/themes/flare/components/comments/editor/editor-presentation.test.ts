// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ theme: "flare", bold: vi.fn(), run: vi.fn() }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() { return probe.theme === "flare"; },
  get isFuwari() { return probe.theme === "fuwari"; },
}));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
vi.mock("@tanstack/react-router", () => ({ ClientOnly: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/features/moments/components/moment-editor-config", () => ({ getMomentExtensions: () => [] }));
vi.mock("@/features/comments/components/editor/config", () => ({ getCommentExtensions: () => [] }));
vi.mock("@/lib/markdown/markdown-paste-handler", () => ({ createMarkdownPasteHandler: () => () => false }));
vi.mock("@/features/image-hosting/hooks/use-comment-image-upload", () => ({ useCommentImageUploader: () => ({ enabled: false, openUpload: vi.fn() }) }));
vi.mock("@/features/comments/components/editor/use-comment-upload-guard", () => ({ useCommentUploadGuard: () => ({ pending: false, pendingRef: { current: false }, run: vi.fn() }) }));
vi.mock("@/lib/markdown/markdown-mode", async () => {
  const { useState } = await import("react");
  return { useMarkdownMode: () => {
    const [mode, setMode] = useState("rich");
    const [markdownText, setMarkdownText] = useState("");
    return { mode, markdownText, setMarkdownText, converting: false,
      switchToMarkdown: () => setMode("markdown"),
      switchToRich: async () => { setMode("rich"); return null; },
    };
  } };
});
vi.mock("@tiptap/react", async () => {
  const { createElement } = await import("react");
  const chain = {
    focus: () => chain,
    toggleBold: () => { probe.bold(); return chain; },
    run: probe.run,
  };
  const editor = {
    isEmpty: true,
    isDestroyed: false,
    isActive: (mark: string) => mark === "bold",
    getJSON: () => ({ type: "doc", content: [] }),
    getAttributes: () => ({}),
    chain: () => chain,
  };
  return {
    useEditor: () => editor,
    useEditorState: ({ selector }: { selector: (context: { editor: typeof editor }) => unknown }) => selector({ editor }),
    EditorContent: ({ className }: { className?: string }) => createElement("div", { className, contentEditable: true, role: "textbox", "aria-label": "Rich editor", suppressContentEditableWarning: true }),
  };
});

import { MomentEditor } from "@/features/moments/components/moment-editor";
import { CommentEditor } from "../view/comment-editor";

beforeEach(() => { probe.theme = "flare"; probe.bold.mockReset(); probe.run.mockReset(); });
afterEach(cleanup);

describe("Flare editor presentation and interactions", () => {
  it.each(["comment", "moment"])("uses named touch-sized %s tools and readable Markdown", (kind) => {
    const { container } = render(kind === "comment"
      ? createElement(CommentEditor, { onSubmit: vi.fn() })
      : createElement(MomentEditor, { onSubmit: vi.fn() }));
    expect(container.firstElementChild?.classList.contains("flare-content-editor")).toBe(true);
    const bold = screen.getByRole("button", { name: "comments_editor_toolbar_bold" });
    expect(bold.getAttribute("aria-pressed")).toBe("true");
    expect(bold.classList.contains("min-h-11")).toBe(true);
    fireEvent.click(bold);
    expect(probe.bold).toHaveBeenCalledOnce();
    expect(probe.run).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "editor_mode_markdown" }));
    const input = screen.getByRole("textbox");
    expect(input.tagName).toBe("TEXTAREA");
    expect(input.classList.contains("font-sans")).toBe(true);
    fireEvent.change(input, { target: { value: "A readable draft" } });
    expect((input as HTMLTextAreaElement).value).toBe("A readable draft");
    const help = screen.getByText("comments_editor_support_markdown");
    expect(help.classList.contains("font-sans")).toBe(true);
    expect(help.classList.contains("text-sm")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "editor_mode_rich" }));
    expect(screen.getByRole("textbox", { name: "Rich editor" })).toBeTruthy();
  });

  it.each(["default", "fuwari"])("retains the shared MomentEditor %s presentation", (theme) => {
    probe.theme = theme;
    const { container } = render(createElement(MomentEditor, { onSubmit: vi.fn() }));
    expect(container.firstElementChild?.classList.contains("flare-content-editor")).toBe(false);
    expect(screen.getByRole("button", { name: "comments_editor_toolbar_bold" }).classList.contains("min-h-11")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "editor_mode_markdown" }));
    expect(screen.getByRole("textbox").classList.contains("font-mono")).toBe(true);
    expect(screen.getByText("comments_editor_support_markdown").classList.contains("text-[10px]")).toBe(true);
  });
});

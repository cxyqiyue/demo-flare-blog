// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/react";
import type { PostEditorData } from "./types";
const probe = vi.hoisted(() => ({ published: vi.fn(), parse: vi.fn(async (text: string): Promise<JSONContent> => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })) }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: [] }) }));
vi.mock("@tanstack/react-router", () => ({ useBlocker: () => ({ status: "idle" }) }));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({ markdownToJsonContent: probe.parse }));
vi.mock("@/features/import-export/utils/markdown-serializer", () => ({ jsonContentToMarkdown: () => "initial markdown" }));
vi.mock("@/features/posts/editor/config", () => ({ extensions: [] }));
vi.mock("@/features/tags/queries", () => ({ tagsAdminQueryOptions: () => ({}) }));
vi.mock("@/components/tiptap-editor", () => ({ Editor: () => null }));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock("@/features/categories/components/category-select", () => ({ CategorySelect: () => null }));
vi.mock("@/features/theme/themes/default/components/content/content-renderer", () => ({ ContentRenderer: () => null }));
vi.mock("@/features/theme/themes/flare/components/content/content-renderer", () => ({ ContentRenderer: () => null }));
vi.mock("@/features/theme/themes/flare/components/admin/page", () => ({ FlareAdminPanel: ({ children }: { children: ReactNode }) => children }));
vi.mock("./ai-article-panel", () => ({ AiArticlePanel: () => null }));
vi.mock("./editor-table-of-contents", () => ({ EditorTableOfContents: () => null }));
vi.mock("./post-editor-history-panel", () => ({ PostEditorHistoryPanel: () => null }));
vi.mock("./post-editor-status-bar", () => ({ PostEditorStatusBar: () => null }));
vi.mock("./post-editor-metadata", () => ({ PostEditorMetadata: ({ post, onPostChange }: { post: PostEditorData; onPostChange: (change: Partial<PostEditorData>) => void }) => createElement("div", null,
  createElement("output", { "data-testid": "tags" }, post.tagIds.join(",")),
  createElement("button", { onClick: () => onPostChange({ tagIds: [2] }) }, "tags two"),
  createElement("button", { onClick: () => onPostChange({ tagIds: [1] }) }, "tags one")) }));
vi.mock("./post-editor-header", () => ({ PostEditorHeader: ({ onProcess }: { onProcess: () => void }) => createElement("button", { onClick: onProcess }, "publish") }));
vi.mock("./hooks", async () => {
  const { useAutoSave } = await import("./hooks/use-auto-save");
  return { useAutoSave, usePostActions: ({ saveBeforePublish }: { saveBeforePublish: () => Promise<PostEditorData> }) => ({
    handleProcessData: async () => { const post = await saveBeforePublish(); probe.published(post); },
    processState: "IDLE", isDirty: true, contentStats: { chars: 0, words: 0 },
  }) };
});
import { defaultPostData } from "./types";
import { PostEditor } from "./index";
beforeEach(() => { vi.useFakeTimers(); probe.published.mockClear(); probe.parse.mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("Post editor latest draft boundaries", () => {
  it("publishes Markdown typed before the conversion debounce fires", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(createElement(PostEditor, { initialData: { ...defaultPostData, id: 7, tagIds: [1] }, onSave }));
    fireEvent.click(screen.getByRole("button", { name: "editor_mode_markdown" }));
    fireEvent.change(screen.getByRole("textbox", { name: "editor_mode_markdown" }), { target: { value: "newest markdown" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "publish" })); });
    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0][0] as PostEditorData;
    expect(JSON.stringify(saved.contentJson)).toContain("newest markdown");
    expect(probe.published).toHaveBeenCalledWith(saved);
  });
  it("does not replace a local tag edit back to the old value with an older save acknowledgement", () => {
    const initialData = { ...defaultPostData, id: 7, tagIds: [1] }; const onSave = vi.fn();
    const view = render(createElement(PostEditor, { initialData, onSave }));
    fireEvent.click(screen.getByText("tags two")); fireEvent.click(screen.getByText("tags one"));
    view.rerender(createElement(PostEditor, { initialData: { ...initialData, tagIds: [2] }, onSave }));
    expect(screen.getByTestId("tags").textContent).toBe("1");
  });
  it("keeps parsing until the Markdown is current when input changes during conversion", async () => {
    let finish!: (json: JSONContent) => void;
    probe.parse.mockImplementationOnce(() => new Promise(yes => { finish = yes; }));
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(createElement(PostEditor, { initialData: { ...defaultPostData, id: 7 }, onSave }));
    fireEvent.click(screen.getByRole("button", { name: "editor_mode_markdown" }));
    const textarea = screen.getByRole("textbox", { name: "editor_mode_markdown" });
    fireEvent.change(textarea, { target: { value: "first source" } });
    fireEvent.click(screen.getByRole("button", { name: "publish" }));
    fireEvent.change(textarea, { target: { value: "last source" } });
    await act(async () => { finish({ type: "doc" }); });
    expect(JSON.stringify(onSave.mock.calls[0][0].contentJson)).toContain("last source");
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(onSave).toHaveBeenCalledOnce();
  });
});

// @vitest-environment jsdom

import { waitFor } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const parser = vi.hoisted(() => ({ convert: vi.fn() }));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: parser.convert,
}));

import { createMarkdownPasteHandler } from "./markdown-paste-handler";

const editors: Editor[] = [];
function makeEditor(text = "") {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [StarterKit],
    injectCSS: false,
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          ...(text ? { content: [{ type: "text", text }] } : {}),
        },
      ],
    },
  });
  editors.push(editor);
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  return editor;
}
function clipboard(text: string, html = "") {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) =>
        type === "text/html" ? html : type === "text/plain" ? text : "",
    },
  });
  return event as ClipboardEvent;
}
function deferred() {
  let resolve!: (value: JSONContent) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<JSONContent>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const converted: JSONContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "converted", marks: [{ type: "bold" }] }],
    },
  ],
};
beforeEach(() => parser.convert.mockReset());
afterEach(() => {
  for (const editor of editors.splice(0))
    if (!editor.isDestroyed) editor.destroy();
  document.body.replaceChildren();
});

describe("Markdown paste with actual Tiptap editors", () => {
  it("awaits conversion then inserts structured content into the original live editor", async () => {
    const editor = makeEditor();
    const pending = deferred();
    parser.convert.mockReturnValueOnce(pending.promise);
    const event = clipboard("**converted**");
    expect(createMarkdownPasteHandler(() => editor)(editor.view, event)).toBe(
      true,
    );
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(parser.convert).toHaveBeenCalledExactlyOnceWith("**converted**"),
    );
    expect(editor.getText()).toBe("");
    pending.resolve(converted);
    await waitFor(() => expect(editor.getText()).toBe("converted"));
    expect(editor.getJSON().content?.[0].content?.[0].marks).toEqual([
      { type: "bold" },
    ]);
  });

  it.each([
    "replacement",
    "destroyed",
    "readonly",
    "unmounted",
  ])("drops a deferred success if the editor becomes %s", async (state) => {
    const original = makeEditor("original");
    let current: Editor | null = original;
    const pending = deferred();
    parser.convert.mockReturnValueOnce(pending.promise);
    const handler = createMarkdownPasteHandler(() => current);
    expect(handler(original.view, clipboard("**converted**"))).toBe(true);
    await waitFor(() => expect(parser.convert).toHaveBeenCalledTimes(1));
    const before = original.getJSON();
    let replacement: Editor | undefined;
    if (state === "replacement") {
      replacement = makeEditor("new draft");
      current = replacement;
    }
    if (state === "destroyed") original.destroy();
    if (state === "readonly") original.setEditable(false);
    if (state === "unmounted") current = null;
    pending.resolve(converted);
    await pending.promise;
    await vi.dynamicImportSettled();
    expect(original.getJSON()).toEqual(before);
    if (replacement) expect(replacement.getText()).toBe("new draft");
  });

  it.each([
    "reject",
    "throw",
  ])("inserts exact safe plaintext when conversion fails by %s", async (failure) => {
    const editor = makeEditor();
    const text =
      '# Heading\n<img src=x onerror="alert(1)">\n<script>alert(2)</script> & **text**';
    if (failure === "throw")
      parser.convert.mockImplementationOnce(() => {
        throw new Error("parser failed");
      });
    else parser.convert.mockRejectedValueOnce(new Error("parser failed"));
    const event = clipboard(text);
    expect(createMarkdownPasteHandler(() => editor)(editor.view, event)).toBe(
      true,
    );
    await waitFor(() => expect(editor.getText()).toBe(text));
    expect(editor.view.dom.querySelector("img, script, h1, strong")).toBeNull();
    expect(editor.getJSON().content?.[0].content).toEqual([
      { type: "text", text },
    ]);
  });

  it("does not apply even the plaintext fallback to a replacement editor", async () => {
    const original = makeEditor("old draft");
    let current: Editor | null = original;
    const pending = deferred();
    parser.convert.mockReturnValueOnce(pending.promise);
    createMarkdownPasteHandler(() => current)(
      original.view,
      clipboard("**next**"),
    );
    await waitFor(() => expect(parser.convert).toHaveBeenCalledTimes(1));
    const replacement = makeEditor("new draft");
    current = replacement;
    pending.reject(new Error("offline"));
    await pending.promise.catch(() => {});
    await vi.dynamicImportSettled();
    expect(original.getText()).toBe("old draft");
    expect(replacement.getText()).toBe("new draft");
  });

  it.each([
    ["plain words", ""],
    ["", ""],
    ["**rich**", "<strong>rich</strong>"],
  ])("leaves ordinary or rich clipboard content to Tiptap", (text, html) => {
    const editor = makeEditor();
    const event = clipboard(text, html);
    expect(createMarkdownPasteHandler(() => editor)(editor.view, event)).toBe(
      false,
    );
    expect(event.defaultPrevented).toBe(false);
    expect(parser.convert).not.toHaveBeenCalled();
  });

  it("does not prevent native paste when editor identity/view/editability is already invalid", () => {
    const editor = makeEditor();
    const other = makeEditor();
    const handler = createMarkdownPasteHandler(() => editor);
    const mismatch = clipboard("**content**");
    expect(handler(other.view, mismatch)).toBe(false);
    expect(mismatch.defaultPrevented).toBe(false);
    editor.setEditable(false);
    const readonly = clipboard("**content**");
    expect(handler(editor.view, readonly)).toBe(false);
    expect(readonly.defaultPrevented).toBe(false);
    const missing = clipboard("**content**");
    expect(createMarkdownPasteHandler(() => null)(other.view, missing)).toBe(
      false,
    );
    expect(missing.defaultPrevented).toBe(false);
  });
});

// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { describe, expect, it, vi } from "vitest";
import { ImageExtension } from "./index";

describe("editor image before React node views mount", () => {
  it.each([
    [
      "http://127.0.0.1:4318/image/photo.svg",
      "strict-origin-when-cross-origin",
    ],
    ["/media/file/r2/local.png", "strict-origin-when-cross-origin"],
    [
      "http://localhost:3000/media/file/r2/local.png",
      "strict-origin-when-cross-origin",
    ],
  ])("sets policy before ProseMirror can load %s", (src, policy) => {
    const observed: Array<string | null> = [];
    const original = Element.prototype.setAttribute;
    const spy = vi
      .spyOn(Element.prototype, "setAttribute")
      .mockImplementation(function (this: Element, name, value) {
        if (this instanceof HTMLImageElement && name === "src" && value === src)
          observed.push(this.getAttribute("referrerpolicy"));
        return original.call(this, name, value);
      });
    let editor: Editor | undefined;
    try {
      editor = new Editor({
        element: document.createElement("div"),
        extensions: [Document, Paragraph, Text, ImageExtension],
        content: {
          type: "doc",
          content: [{ type: "image", attrs: { src, alt: "Photo" } }],
        },
      });
      expect(observed.length).toBeGreaterThan(0);
      expect(observed.every((value) => value === policy)).toBe(true);
      expect(
        editor.view.dom.querySelector("img")?.getAttribute("referrerpolicy"),
      ).toBe(policy);
      expect(
        editor.view.dom.querySelector("img")?.getAttribute("crossorigin"),
      ).toBeNull();
    } finally {
      editor?.destroy();
      spy.mockRestore();
    }
  });
});

// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import TableOfContents from "@tiptap/extension-table-of-contents";
import type { Editor as TiptapEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/features/image-hosting/utils/upload-editor-image", () => ({
  uploadEditorImage: vi.fn(),
}));
vi.mock("@/lib/errors/error-handler", () => ({ handleServerError: vi.fn() }));
vi.mock("@/lib/errors/request-errors", () => ({ parseRequestError: vi.fn() }));
vi.mock("./ui/editor-toolbar", () => ({ default: () => null }));
vi.mock("./ui/table-bubble-menu", () => ({ TableBubbleMenu: () => null }));
vi.mock("./ui/insert-modal", () => ({ default: () => null }));
vi.mock("./ui/formula-modal", () => ({ FormulaModal: () => null }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { Editor } from "./index";

afterEach(cleanup);

it("does not report initial TOC normalization as an edit, but reports subsequent user content", async () => {
  let editor: TiptapEditor | undefined;
  const onChange = vi.fn();
  render(
    <Editor
      extensions={[
        StarterKit,
        TableOfContents.configure({ getId: () => "local-heading" }),
      ]}
      content={{
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Local heading" }],
          },
        ],
      }}
      onCreated={(created) => {
        editor = created;
      }}
      onChange={onChange}
    />,
  );
  await waitFor(() => expect(editor?.isInitialized).toBe(true));
  expect(editor?.getJSON().content?.[0].attrs?.["data-toc-id"]).toBe(
    "local-heading",
  );
  expect(onChange).not.toHaveBeenCalled();
  act(() => {
    editor?.commands.insertContent("real edit ");
  });
  expect(onChange).toHaveBeenCalledOnce();
  expect(JSON.stringify(onChange.mock.calls[0][0])).toContain("real edit");
});

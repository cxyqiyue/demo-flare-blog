// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { JSONContent } from "@tiptap/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { openUpload, insertedImage } = vi.hoisted(() => ({
  openUpload: vi.fn<() => Promise<string[]>>(),
  insertedImage: vi.fn(),
}));

type TestEditor = {
  isDestroyed: boolean;
  readonly isEmpty: boolean;
  getJSON: () => JSONContent;
  getAttributes: () => Record<string, unknown>;
  subscribe: (listener: () => void) => () => void;
  commands: {
    clearContent: () => void;
    setContent: (content: JSONContent) => void;
  };
  chain: () => { focus: () => unknown };
};
vi.mock("@tiptap/react", async () => {
  const { createElement, useEffect, useState, useSyncExternalStore } =
    await import("react");
  return {
    useEditor: () => {
      const [editor] = useState(() => {
        let content: JSONContent = {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "retained draft" }],
            },
          ],
        };
        const listeners = new Set<() => void>();
        const setContent = (next: JSONContent) => {
          content = next;
          for (const listener of listeners) listener();
        };
        return {
          isDestroyed: false,
          get isEmpty() {
            return !content.content?.length;
          },
          getJSON: () => content,
          getAttributes: () => ({}),
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
          commands: {
            clearContent: () => setContent({ type: "doc", content: [] }),
            setContent,
          },
          chain: () => {
            let image: { src: string } | undefined;
            const chain = {
              focus: () => chain,
              setImage: (attrs: { src: string }) => {
                image = attrs;
                return chain;
              },
              run: () => {
                if (image) {
                  insertedImage(image.src);
                  setContent({
                    ...content,
                    content: [
                      ...(content.content ?? []),
                      { type: "image", attrs: image },
                    ],
                  });
                }
                return true;
              },
            };
            return chain;
          },
        };
      });
      useEffect(() => {
        editor.isDestroyed = false;
        return () => {
          editor.isDestroyed = true;
        };
      }, [editor]);
      return editor;
    },
    useEditorState: <T>({
      editor,
      selector,
    }: {
      editor: TestEditor;
      selector: (context: { editor: TestEditor }) => T;
    }): T => {
      useSyncExternalStore(editor.subscribe, editor.getJSON, editor.getJSON);
      return selector({ editor });
    },
    EditorContent: ({ editor }: { editor: TestEditor }) => {
      const content = useSyncExternalStore(
        editor.subscribe,
        editor.getJSON,
        editor.getJSON,
      );
      return createElement(
        "output",
        { "data-testid": "rich-body" },
        JSON.stringify(content),
      );
    },
  };
});
vi.mock("@/features/image-hosting/hooks/use-comment-image-upload", () => ({
  useCommentImageUploader: () => ({ enabled: true, openUpload }),
}));
vi.mock("@/features/comments/components/editor/config", () => ({
  getCommentExtensions: () => [],
}));
vi.mock("@/lib/markdown/markdown-paste-handler", () => ({
  createMarkdownPasteHandler: () => () => false,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: async (text: string) => JSON.parse(text),
}));
vi.mock("@/features/import-export/utils/markdown-serializer", () => ({
  jsonContentToMarkdown: (content: JSONContent) => JSON.stringify(content),
}));
vi.mock("@/components/ui/button", async () => {
  const { createElement } = await import("react");
  return {
    Button: ({
      children,
      onClick,
      disabled,
    }: {
      children: import("react").ReactNode;
      onClick?: () => void;
      disabled?: boolean;
    }) => createElement("button", { onClick, disabled }, children),
  };
});
vi.mock(
  "@/features/theme/themes/default/components/comments/editor/comment-editor-toolbar",
  async () => {
    const { createElement } = await import("react");
    return {
      default: ({
        onImageClick,
        onToggleMarkdown,
      }: {
        onImageClick: () => void;
        onToggleMarkdown: () => void;
      }) =>
        createElement(
          "div",
          null,
          createElement("button", { onClick: onImageClick }, "upload image"),
          createElement("button", { onClick: onToggleMarkdown }, "toggle mode"),
        ),
    };
  },
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/editor/comment-editor-toolbar",
  async () => {
    const { createElement } = await import("react");
    return {
      default: ({
        onImageClick,
        onToggleMarkdown,
      }: {
        onImageClick: () => void;
        onToggleMarkdown: () => void;
      }) =>
        createElement(
          "div",
          null,
          createElement("button", { onClick: onImageClick }, "upload image"),
          createElement("button", { onClick: onToggleMarkdown }, "toggle mode"),
        ),
    };
  },
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/editor/comment-editor-toolbar",
  async () => {
    const { createElement } = await import("react");
    return {
      default: ({
        onImageClick,
        onToggleMarkdown,
      }: {
        onImageClick: () => void;
        onToggleMarkdown: () => void;
      }) =>
        createElement(
          "div",
          null,
          createElement("button", { onClick: onImageClick }, "upload image"),
          createElement("button", { onClick: onToggleMarkdown }, "toggle mode"),
        ),
    };
  },
);
vi.mock(
  "@/features/theme/themes/default/components/comments/editor/comment-insert-modal",
  () => ({ default: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/editor/comment-insert-modal",
  () => ({ default: () => null }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/editor/comment-insert-modal",
  () => ({ FuwariInsertModal: () => null }),
);

import { CommentEditor as DefaultEditor } from "@/features/theme/themes/default/components/comments/view/comment-editor";
import { CommentEditor as FlareEditor } from "@/features/theme/themes/flare/components/comments/view/comment-editor";
import { FuwariCommentEditor } from "@/features/theme/themes/fuwari/components/comments/editor/comment-editor";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(cleanup);
beforeEach(() => {
  openUpload.mockReset();
  insertedImage.mockReset();
});

for (const [theme, Editor] of [
  ["Default", DefaultEditor],
  ["Flare", FlareEditor],
  ["Fuwari", FuwariCommentEditor],
] as const) {
  describe(`${theme} comment upload lifecycle`, () => {
    it("locks duplicate upload, mode changes and submission until the image is retained in the draft", async () => {
      const upload = deferred<string[]>();
      openUpload.mockReturnValue(upload.promise);
      const onSubmit = vi.fn().mockResolvedValue(false);
      render(createElement(Editor, { onSubmit }));
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "upload image" }));
        fireEvent.click(screen.getByRole("button", { name: "upload image" }));
        fireEvent.click(screen.getByRole("button", { name: "toggle mode" }));
        fireEvent.click(
          screen.getByRole("button", { name: "comments_editor_submit" }),
        );
      });
      expect(openUpload).toHaveBeenCalledTimes(1);
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox")).toBeNull();
      await act(async () => {
        upload.resolve(["https://media.invalid/comment.png"]);
        await upload.promise;
      });
      expect(screen.getByTestId("rich-body").textContent).toContain(
        "retained draft",
      );
      expect(insertedImage).toHaveBeenCalledExactlyOnceWith(
        "https://media.invalid/comment.png",
      );
      fireEvent.click(screen.getByRole("button", { name: "toggle mode" }));
      const markdown = await screen.findByRole("textbox");
      expect((markdown as HTMLTextAreaElement).value).toContain(
        "https://media.invalid/comment.png",
      );
      fireEvent.click(
        screen.getByRole("button", { name: "comments_editor_submit" }),
      );
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(onSubmit.mock.calls[0][0])).toContain(
        "comment.png",
      );
      expect((markdown as HTMLTextAreaElement).value).toContain(
        "retained draft",
      );
    });

    it("releases the pending lock on rejection and cancellation while retaining the draft for retry", async () => {
      const upload = deferred<string[]>();
      openUpload.mockReturnValueOnce(upload.promise).mockResolvedValueOnce([]);
      const onSubmit = vi.fn().mockResolvedValue(false);
      render(createElement(Editor, { onSubmit }));
      fireEvent.click(screen.getByRole("button", { name: "upload image" }));
      await act(async () => {
        upload.reject(new Error("upload failed"));
        await upload.promise.catch(() => undefined);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "upload image" }));
      });
      expect(openUpload).toHaveBeenCalledTimes(2);
      expect(insertedImage).not.toHaveBeenCalled();
      expect(screen.getByTestId("rich-body").textContent).toContain(
        "retained draft",
      );
      fireEvent.click(
        screen.getByRole("button", { name: "comments_editor_submit" }),
      );
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId("rich-body").textContent).toContain(
        "retained draft",
      );
    });

    it("discards a late image after the requesting editor unmounts", async () => {
      const upload = deferred<string[]>();
      openUpload.mockReturnValueOnce(upload.promise);
      const view = render(createElement(Editor, { onSubmit: vi.fn() }));
      fireEvent.click(screen.getByRole("button", { name: "upload image" }));
      view.unmount();
      await act(async () => {
        upload.resolve(["https://media.invalid/stale.png"]);
        await upload.promise;
      });
      expect(insertedImage).not.toHaveBeenCalled();
    });
  });
}

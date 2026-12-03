import type { EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import { hasMarkdownSyntax } from "@/lib/markdown/markdown-detect";

/** Convert Markdown-only pastes, leaving rich HTML and ordinary text to Tiptap. */
export function createMarkdownPasteHandler(
  getEditor: () => Editor | null,
): (view: EditorView, event: ClipboardEvent) => boolean {
  return (view, event) => {
    if (event.clipboardData?.getData("text/html")) return false;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text.trim() || !hasMarkdownSyntax(text)) return false;

    const editor = getEditor();
    if (
      !editor ||
      editor.isDestroyed ||
      !editor.isEditable ||
      editor.view !== view
    )
      return false;
    const isCurrent = () =>
      getEditor() === editor &&
      !editor.isDestroyed &&
      editor.isEditable &&
      editor.view === view;
    event.preventDefault();
    void (async () => {
      try {
        const { markdownToJsonContent } = await import(
          "@/features/import-export/utils/markdown-parser"
        );
        const doc = await markdownToJsonContent(text);
        if (isCurrent()) editor.commands.insertContent(doc.content ?? []);
      } catch {
        if (!isCurrent()) return;
        // A string passed to insertContent is parsed as HTML. A transaction
        // inserts the exact clipboard text, including angle brackets/newlines.
        view.dispatch(view.state.tr.insertText(text));
      }
    })();
    return true;
  };
}

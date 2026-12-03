import type { JSONContent, Editor as TiptapEditor } from "@tiptap/react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { FileText, Loader2, Send } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { getCommentExtensions } from "@/features/comments/components/editor/config";
import { useCommentUploadGuard } from "@/features/comments/components/editor/use-comment-upload-guard";
import { useCommentImageUploader } from "@/features/image-hosting/hooks/use-comment-image-upload";
import { submitUnchangedDraft } from "@/lib/editor/submit-draft";
import { normalizeLinkHref } from "@/lib/links/normalize-link-href";
import { useMarkdownMode } from "@/lib/markdown/markdown-mode";
import { createMarkdownPasteHandler } from "@/lib/markdown/markdown-paste-handler";
import { m } from "@/paraglide/messages";
import FuwariCommentEditorToolbar from "./comment-editor-toolbar";
import type { ModalType } from "./comment-insert-modal";
import { FuwariInsertModal } from "./comment-insert-modal";

interface CommentEditorProps {
  onSubmit: (content: JSONContent) => Promise<boolean | undefined>;
  isSubmitting?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
  submitLabel?: string;
}

export const FuwariCommentEditor = ({
  onSubmit,
  isSubmitting,
  autoFocus,
  onCancel,
  submitLabel,
}: CommentEditorProps) => {
  const actualSubmitLabel = submitLabel || m.comments_editor_submit();

  const [modalType, setModalType] = useState<ModalType>(null);
  const [modalInitialUrl, setModalInitialUrl] = useState("");

  const markdownMode = useMarkdownMode();
  const { mode, markdownText, setMarkdownText, converting } = markdownMode;

  const editorRef = useRef<TiptapEditor | null>(null);
  const submittingRef = useRef(false);
  const uploadGuard = useCommentUploadGuard();
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const handlePaste = useCallback(
    createMarkdownPasteHandler(() => editorRef.current),
    [],
  );

  const editor = useEditor({
    extensions: getCommentExtensions(),
    content: "",
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      handlePaste,
      attributes: {
        class:
          "min-h-[80px] w-full bg-transparent py-2 text-sm focus:outline-none fuwari-text-75 max-w-none",
      },
    },
  });
  editorRef.current = editor;

  const { isEmpty } = useEditorState({
    editor,
    selector: (ctx) => ({
      isEmpty: ctx.editor.isEmpty,
    }),
  });

  const { enabled: imageHostingEnabled, openUpload } =
    useCommentImageUploader();

  const openLinkModal = useCallback(() => {
    const previousUrl = editor.getAttributes("link").href as string | undefined;
    setModalInitialUrl(previousUrl || "");
    setModalType("LINK");
  }, [editor]);

  const openImageModal = useCallback(() => {
    if (
      converting ||
      isSubmitting ||
      submittingRef.current ||
      uploadGuard.pendingRef.current
    )
      return;
    if (imageHostingEnabled) {
      void uploadGuard.run(openUpload, (urls) => {
        if (
          editor.isDestroyed ||
          editorRef.current !== editor ||
          modeRef.current !== "rich"
        )
          return;
        for (const url of urls) {
          editor.chain().focus().setImage({ src: url }).run();
        }
      });
      return;
    }
    setModalInitialUrl("");
    setModalType("IMAGE");
  }, [
    editor,
    imageHostingEnabled,
    openUpload,
    converting,
    isSubmitting,
    uploadGuard.run,
    uploadGuard.pendingRef,
  ]);

  const handleToggleMode = () => {
    if (
      converting ||
      isSubmitting ||
      submittingRef.current ||
      uploadGuard.pendingRef.current
    )
      return;
    if (mode === "markdown") {
      void markdownMode.switchToRich().then((json) => {
        if (json && editor && !editor.isDestroyed)
          editor.commands.setContent(json);
      });
    } else {
      markdownMode.switchToMarkdown(editor ? editor.getJSON() : null);
    }
  };

  const handleSubmit = async () => {
    if (
      isSubmitting ||
      converting ||
      submittingRef.current ||
      uploadGuard.pendingRef.current
    )
      return;
    if (mode === "markdown" ? !markdownText.trim() : isEmpty) return;
    submittingRef.current = true;
    try {
      if (mode === "markdown") {
        await markdownMode.submitInMarkdown(onSubmit);
      } else {
        await submitUnchangedDraft(
          editor.getJSON(),
          onSubmit,
          () => editor.getJSON(),
          () => {
            if (!editor.isDestroyed) editor.commands.clearContent();
          },
        );
      }
    } catch {
      // Error handled by parent hook; retain the current draft for retry.
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className="relative rounded-(--fuwari-radius-large) border border-(--fuwari-input-border) bg-transparent transition-all duration-300 overflow-hidden focus-within:bg-(--fuwari-primary)/5 focus-within:border-(--fuwari-primary)/50 focus-within:shadow-sm">
      {mode === "rich" ? (
        <>
          {/* Toolbar */}
          <div className="border-b border-black/5 dark:border-white/5 px-1 py-0.5">
            <FuwariCommentEditorToolbar
              editor={editor}
              onLinkClick={openLinkModal}
              onImageClick={openImageModal}
              onToggleMarkdown={handleToggleMode}
            />
          </div>

          <EditorContent
            editor={editor}
            className="min-h-25 w-full px-4 py-3"
          />
        </>
      ) : (
        <>
          {/* Markdown toolbar */}
          <div className="flex flex-wrap items-center gap-0.5 p-1 border-b border-black/5 dark:border-white/5">
            <button
              onClick={handleToggleMode}
              title={m.editor_mode_rich()}
              type="button"
              disabled={uploadGuard.pending || converting || isSubmitting}
              className="p-1.5 shrink-0 rounded-md transition-all duration-200 fuwari-text-50 hover:bg-black/5 dark:hover:bg-white/10 hover:fuwari-text-75 flex items-center justify-center"
            >
              <FileText size={14} />
            </button>
            <span className="fuwari-text-30 text-xs uppercase tracking-widest">
              {m.editor_mode_markdown()}
            </span>
          </div>
          <textarea
            value={markdownText}
            onChange={(event) => setMarkdownText(event.target.value)}
            placeholder={m.comments_editor_placeholder()}
            spellCheck={false}
            className="min-h-[80px] w-full bg-transparent px-4 py-3 text-sm leading-relaxed fuwari-text-75 max-w-none font-mono resize-y focus:outline-none"
          />
        </>
      )}

      <div className="flex items-center justify-between px-4 pb-3 pt-2 border-t border-black/5 dark:border-white/5">
        <span className="fuwari-text-30 text-xs">
          {m.comments_editor_support_markdown()}
        </span>
        <div className="flex items-center gap-3">
          {onCancel && (
            <button
              onClick={onCancel}
              className="fuwari-text-50 text-sm hover:fuwari-text-75 transition-colors"
            >
              {m.comments_editor_cancel()}
            </button>
          )}
          <button
            disabled={
              (mode === "markdown" ? !markdownText.trim() : isEmpty) ||
              isSubmitting ||
              converting ||
              uploadGuard.pending
            }
            onClick={handleSubmit}
            className="fuwari-btn-primary h-8 px-4 text-sm rounded-lg gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span>
              {isSubmitting || converting
                ? m.comments_editor_submitting()
                : actualSubmitLabel}
            </span>
            {isSubmitting || converting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Send size={14} />
            )}
          </button>
        </div>
      </div>

      <FuwariInsertModal
        type={modalType}
        initialUrl={modalInitialUrl}
        onClose={() => setModalType(null)}
        onSubmit={(url, attrs) => {
          if (modalType === "LINK") {
            const href = normalizeLinkHref(url);
            if (href === "") {
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
            } else {
              editor
                .chain()
                .focus()
                .extendMarkRange("link")
                .setLink({ href })
                .run();
            }
          } else if (modalType === "IMAGE") {
            editor
              .chain()
              .focus()
              .setImage({ src: url, ...attrs })
              .run();
          }
          setModalType(null);
        }}
      />
    </div>
  );
};

import type { JSONContent, Editor as TiptapEditor } from "@tiptap/react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { FileText, Loader2, Send } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { getCommentExtensions } from "@/features/comments/components/editor/config";
import { useCommentUploadGuard } from "@/features/comments/components/editor/use-comment-upload-guard";
import { useCommentImageUploader } from "@/features/image-hosting/hooks/use-comment-image-upload";
import { submitUnchangedDraft } from "@/lib/editor/submit-draft";
import { normalizeLinkHref } from "@/lib/links/normalize-link-href";
import { useMarkdownMode } from "@/lib/markdown/markdown-mode";
import { createMarkdownPasteHandler } from "@/lib/markdown/markdown-paste-handler";
import { m } from "@/paraglide/messages";
import CommentEditorToolbar from "../editor/comment-editor-toolbar";
import type { ModalType } from "../editor/comment-insert-modal";
import InsertModal from "../editor/comment-insert-modal";

interface CommentEditorProps {
  onSubmit: (content: JSONContent) => Promise<boolean | undefined>;
  isSubmitting?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
  submitLabel?: string;
}

export const CommentEditor = ({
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
          "min-h-[80px] w-full bg-transparent py-2 text-sm focus:outline-none placeholder:text-muted-foreground max-w-none",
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
    <div className="flare-content-editor relative group/editor overflow-hidden rounded-2xl border border-border bg-card focus-within:ring-2 focus-within:ring-ring/20">
      {mode === "rich" ? (
        <>
          {/* Toolbar - Always visible at top */}
          <div className="border-b border-border/10 p-1 bg-background/50 backdrop-blur-sm sticky top-0 z-10 w-full">
            <CommentEditorToolbar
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
          <div className="flex flex-wrap items-center gap-1 p-1 border-b border-border/10 bg-background/50 backdrop-blur-sm sticky top-0 z-10 w-full">
            <button
              onClick={handleToggleMode}
              title={m.editor_mode_rich()}
              aria-label={m.editor_mode_rich()}
              type="button"
              disabled={uploadGuard.pending || converting || isSubmitting}
              className="min-h-11 min-w-11 p-2 shrink-0 rounded-xl transition-all duration-200 text-muted-foreground hover:bg-muted/50 hover:text-foreground flex items-center justify-center"
            >
              <FileText size={14} />
            </button>
            <span className="text-sm font-sans text-muted-foreground tracking-normal normal-case">
              {m.editor_mode_markdown()}
            </span>
          </div>
          <textarea
            value={markdownText}
            onChange={(event) => setMarkdownText(event.target.value)}
            placeholder={m.comments_editor_placeholder()}
            aria-label={m.comments_editor_placeholder()}
            spellCheck={false}
            className="min-h-[80px] w-full bg-transparent px-4 py-3 text-sm leading-relaxed text-foreground focus:outline-none placeholder:text-muted-foreground max-w-none font-sans resize-y"
          />
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
        <div className="text-sm font-sans text-muted-foreground tracking-normal pl-2">
          {m.comments_editor_support_markdown()}
        </div>
        <div className="flex items-center gap-4">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-11 text-sm font-sans normal-case tracking-normal text-muted-foreground hover:text-foreground transition-colors"
            >
              {m.comments_editor_cancel()}
            </button>
          )}
          <Button
            size="sm"
            disabled={
              (mode === "markdown" ? !markdownText.trim() : isEmpty) ||
              isSubmitting ||
              converting ||
              uploadGuard.pending
            }
            onClick={handleSubmit}
            className="group/btn"
          >
            <span>
              {isSubmitting || converting
                ? m.comments_editor_submitting()
                : actualSubmitLabel}
            </span>
            {isSubmitting || converting ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Send
                size={12}
                className="group-hover/btn:translate-x-0.5 transition-transform"
              />
            )}
          </Button>
        </div>
      </div>

      <InsertModal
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

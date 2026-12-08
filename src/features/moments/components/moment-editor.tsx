import type { JSONContent, Editor as TiptapEditor } from "@tiptap/react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import clsx from "clsx";
import type { LucideIcon } from "lucide-react";
import {
  Bold,
  Code,
  FileCode,
  FileText,
  Heading2,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  Loader2,
  Minus,
  Quote,
  Redo,
  Send,
  SquareCode,
  Strikethrough,
  Table as TableIcon,
  Underline as UnderlineIcon,
  Undo,
} from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { getMomentExtensions } from "@/features/moments/components/moment-editor-config";
import { useMarkdownMode } from "@/lib/markdown/markdown-mode";
import { createMarkdownPasteHandler } from "@/lib/markdown/markdown-paste-handler";
import { isFlare } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

interface MomentEditorProps {
  onSubmit: (content: JSONContent) => Promise<boolean>;
  isSubmitting?: boolean;
  onCancel?: () => void;
  /** Finish only a successful save of the still-current editor session. */
  onSaved?: () => void;
  /** Include associated editable fields, such as the video URL, in the draft. */
  draftKey?: string;
  initialContent?: JSONContent | null;
  allowEmpty?: boolean;
}

interface ToolbarButtonProps {
  onClick: () => void;
  isActive?: boolean;
  icon: LucideIcon;
  label?: string;
}

const ToolbarButton = ({
  onClick,
  isActive,
  icon: Icon,
  label,
}: ToolbarButtonProps) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    aria-pressed={isActive}
    title={label}
    className={clsx(
      isFlare ? "min-h-11 min-w-11 shrink-0 rounded-xl p-2 transition-colors flex items-center justify-center" : "p-1.5 shrink-0 rounded-sm transition-all duration-200 flex items-center justify-center",
      isActive
        ? "bg-foreground text-background"
        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
    )}
  >
    <Icon size={14} />
  </button>
);

export function MomentEditor({
  onSubmit,
  isSubmitting,
  onCancel,
  onSaved,
  draftKey = "",
  initialContent,
  allowEmpty = false,
}: MomentEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<TiptapEditor | null>(null);
  const activeRef = useRef(true);
  const submittingRef = useRef(false);
  const sessionRef = useRef(0);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const markdownMode = useMarkdownMode();
  const { mode, markdownText, setMarkdownText, converting } = markdownMode;
  const draftRef = useRef({ mode, markdownText, draftKey });
  draftRef.current = { mode, markdownText, draftKey };
  const handleMarkdownChange = (text: string) => {
    draftRef.current.markdownText = text;
    setMarkdownText(text);
  };

  const handlePaste = useCallback(
    createMarkdownPasteHandler(() => editorRef.current),
    [],
  );

  const editor = useEditor({
    extensions: getMomentExtensions(),
    content: initialContent ?? "",
    autofocus: "end",
    onCreate: ({ editor: e }) => {
      editorRef.current = e;
    },
    onDestroy: () => {
      editorRef.current = null;
    },
    editorProps: {
      attributes: {
        class:
          "min-h-[120px] w-full bg-transparent py-3 text-sm leading-relaxed text-foreground focus:outline-none placeholder:text-muted-foreground/30 max-w-none",
      },
      handlePaste,
    },
  });

  const {
    isEmpty,
    isBold,
    isItalic,
    isUnderline,
    isStrike,
    isCode,
    isLink,
    isHeading2,
    isBulletList,
    isOrderedList,
    isTaskList,
    isBlockquote,
    isCodeBlock,
    isHighlight,
  } = useEditorState({
    editor,
    selector: (ctx) => ({
      isEmpty: ctx.editor.isEmpty,
      isBold: ctx.editor.isActive("bold"),
      isItalic: ctx.editor.isActive("italic"),
      isUnderline: ctx.editor.isActive("underline"),
      isStrike: ctx.editor.isActive("strike"),
      isCode: ctx.editor.isActive("code"),
      isLink: ctx.editor.isActive("link"),
      isHeading2: ctx.editor.isActive("heading", { level: 2 }),
      isBulletList: ctx.editor.isActive("bulletList"),
      isOrderedList: ctx.editor.isActive("orderedList"),
      isTaskList: ctx.editor.isActive("taskList"),
      isBlockquote: ctx.editor.isActive("blockquote"),
      isCodeBlock: ctx.editor.isActive("codeBlock"),
      isHighlight: ctx.editor.isActive("highlight"),
    }),
  });

  const insertLink = useCallback(() => {
    if (!editor) return;
    const previousUrl = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt(
      m.comments_editor_modal_link_label(),
      previousUrl ?? "",
    );
    if (url === null) return;
    if (url.trim() === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
  }, [editor]);

  const pickImage = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (files.length > 0 && editor) {
        for (const file of files) {
          editor.commands.uploadImage(file);
        }
      }
    },
    [editor],
  );

  const handleToggleMode = () => {
    if (converting || isSubmitting || submittingRef.current) return;
    if (mode === "markdown") {
      void markdownMode.switchToRich().then((json) => {
        if (json && activeRef.current && editor && !editor.isDestroyed) {
          editor.commands.setContent(json);
        }
      });
    } else {
      markdownMode.switchToMarkdown(editor ? editor.getJSON() : null);
    }
  };

  const handleSubmit = async () => {
    if (converting || isSubmitting || submittingRef.current || !editor) return;
    if (
      mode === "markdown"
        ? !markdownText.trim() && !allowEmpty
        : isEmpty && !allowEmpty
    )
      return;
    submittingRef.current = true;
    const session = sessionRef.current;
    const readDraft = () =>
      JSON.stringify({ ...draftRef.current, content: editor.getJSON() });
    const submitted = readDraft();
    const submitCurrentDraft = async (
      content: JSONContent,
    ): Promise<boolean> => {
      const saved = await onSubmit(content);
      if (
        !saved ||
        !activeRef.current ||
        sessionRef.current !== session ||
        editor.isDestroyed ||
        readDraft() !== submitted
      )
        return false;
      // The parent may clear associated fields or close this session only here.
      editor.commands.clearContent();
      onSavedRef.current?.();
      return true;
    };
    try {
      if (mode === "markdown" && markdownText.trim()) {
        await markdownMode.submitInMarkdown(submitCurrentDraft);
      } else {
        await submitCurrentDraft(
          mode === "markdown" ? { type: "doc", content: [] } : editor.getJSON(),
        );
      }
    } catch {
      // The caller reports the failure; keep the complete draft for retry.
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className={isFlare ? "flare-content-editor relative overflow-hidden rounded-2xl border border-border bg-card focus-within:ring-2 focus-within:ring-ring/20" : "relative border border-border/20 bg-muted/5 rounded-sm transition-colors duration-300 hover:border-border/40 focus-within:border-border/50 focus-within:bg-background overflow-hidden"}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/jpg,image/gif,image/webp"
        className="hidden"
        multiple
        onChange={handleFileChange}
      />

      {mode === "rich" ? (
        <>
          <div className="flex flex-wrap items-center gap-1 p-1.5 border-b border-border/10 bg-background/50">
            <ToolbarButton
              onClick={handleToggleMode}
              icon={FileCode}
              label={m.editor_mode_markdown()}
            />
            <ToolbarButton
              onClick={() =>
                editor?.chain().focus().toggleHeading({ level: 2 }).run()
              }
              isActive={isHeading2}
              icon={Heading2}
              label={m.editor_toolbar_heading2()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleBold().run()}
              isActive={isBold}
              icon={Bold}
              label={m.comments_editor_toolbar_bold()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleItalic().run()}
              isActive={isItalic}
              icon={Italic}
              label={m.comments_editor_toolbar_italic()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleUnderline().run()}
              isActive={isUnderline}
              icon={UnderlineIcon}
              label={m.comments_editor_toolbar_underline()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleStrike().run()}
              isActive={isStrike}
              icon={Strikethrough}
              label={m.comments_editor_toolbar_strike()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleCode().run()}
              isActive={isCode}
              icon={Code}
              label={m.comments_editor_toolbar_code()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleHighlight().run()}
              isActive={isHighlight}
              icon={Highlighter}
              label={m.editor_toolbar_highlight()}
            />

            <div className="h-4 w-px bg-border/20 mx-1" />

            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
              isActive={isBulletList}
              icon={List}
              label={m.editor_toolbar_bullet_list()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleOrderedList().run()}
              isActive={isOrderedList}
              icon={ListOrdered}
              label={m.editor_toolbar_ordered_list()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleTaskList().run()}
              isActive={isTaskList}
              icon={ListTodo}
              label={m.editor_toolbar_task_list()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleBlockquote().run()}
              isActive={isBlockquote}
              icon={Quote}
              label={m.editor_toolbar_blockquote()}
            />

            <div className="h-4 w-px bg-border/20 mx-1" />

            <ToolbarButton
              onClick={() =>
                editor
                  ?.chain()
                  .focus()
                  .insertTable({ rows: 2, cols: 3, withHeaderRow: true })
                  .run()
              }
              icon={TableIcon}
              label={m.editor_toolbar_table()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
              isActive={isCodeBlock}
              icon={SquareCode}
              label={m.editor_toolbar_code_block()}
            />
            <ToolbarButton
              onClick={() => editor?.chain().focus().setHorizontalRule().run()}
              icon={Minus}
              label={m.editor_toolbar_horizontal_rule()}
            />

            <div className="h-4 w-px bg-border/20 mx-1" />

            <ToolbarButton
              onClick={insertLink}
              isActive={isLink}
              icon={LinkIcon}
              label={m.comments_editor_toolbar_link()}
            />
            <ToolbarButton
              onClick={pickImage}
              icon={ImageIcon}
              label={m.comments_editor_toolbar_image()}
            />

            <div className="ml-auto flex gap-0.5">
              <ToolbarButton
                onClick={() => editor?.chain().focus().undo().run()}
                icon={Undo}
                label={m.comments_editor_toolbar_undo()}
              />
              <ToolbarButton
                onClick={() => editor?.chain().focus().redo().run()}
                icon={Redo}
                label={m.comments_editor_toolbar_redo()}
              />
            </div>
          </div>

          <EditorContent editor={editor} className="w-full px-4 py-2" />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1 p-1.5 border-b border-border/10 bg-background/50">
            <ToolbarButton
              onClick={handleToggleMode}
              icon={FileText}
              label={m.editor_mode_rich()}
            />
            <span className={isFlare ? "text-sm font-sans text-muted-foreground tracking-normal normal-case" : "text-[10px] font-mono text-muted-foreground/40 tracking-widest uppercase"}>
              {m.editor_mode_markdown()}
            </span>
          </div>
          <textarea
            value={markdownText}
            onChange={(event) => handleMarkdownChange(event.target.value)}
            placeholder={m.moments_composer_placeholder()}
            aria-label={m.moments_composer_placeholder()}
            spellCheck={false}
            className={clsx(
              "min-h-[120px] w-full bg-transparent px-3 py-3 text-sm leading-relaxed text-foreground focus:outline-none resize-y",
              isFlare ? "font-sans placeholder:text-muted-foreground" : "font-mono placeholder:text-muted-foreground/30",
            )}
          />
        </>
      )}

      <div className="flex items-center justify-between px-4 pb-2 pt-2 border-t border-border/10">
        <div className={isFlare ? "text-sm font-sans text-muted-foreground tracking-normal pl-2" : "text-[10px] font-mono text-muted-foreground/30 tracking-widest pl-2"}>
          {m.comments_editor_support_markdown()}
        </div>
        <div className="flex items-center gap-4">
          {onCancel && (
            <button
              type="button"
              onClick={() => {
                sessionRef.current += 1;
                onCancel();
              }}
              className={isFlare ? "min-h-11 text-sm font-sans normal-case tracking-normal text-muted-foreground hover:text-foreground transition-colors" : "text-[10px] uppercase tracking-widest text-muted-foreground/60 hover:text-foreground transition-colors"}
            >
              {m.comments_editor_cancel()}
            </button>
          )}
          <Button
            size="sm"
            disabled={
              (!allowEmpty &&
                (mode === "rich" ? isEmpty : !markdownText.trim())) ||
              isSubmitting ||
              converting
            }
            onClick={handleSubmit}
            className={isFlare ? "min-h-11 px-4 text-sm font-sans font-bold normal-case tracking-normal flex items-center gap-2" : "h-8 px-4 text-[10px] font-bold uppercase tracking-widest flex items-center gap-2"}
          >
            <span>
              {isSubmitting || converting
                ? m.moments_composer_publishing()
                : initialContent
                  ? m.moments_edit_submit()
                  : m.moments_composer_submit()}
            </span>
            {isSubmitting || converting ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Send size={12} />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

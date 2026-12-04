import { Loader2, Save, Sparkles } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { FlareAdminHeader } from "@/features/theme/themes/flare/components/admin/page";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import type { PostEditorData } from "./types";

interface PostEditorHeaderProps {
  post: PostEditorData;
  saveStatus: "SYNCED" | "SAVING" | "PENDING" | "ERROR";
  processState: "IDLE" | "PROCESSING" | "SUCCESS";
  isPostDirty: boolean;
  onPreview: () => void;
  onProcess: () => void;
  onOpenAi: () => void;
  onSave?: () => void;
  isSaveDirty?: boolean;
}

export function PostEditorHeader({
  post,
  saveStatus,
  processState,
  isPostDirty,
  onPreview,
  onProcess,
  onOpenAi,
  onSave,
  isSaveDirty = false,
}: PostEditorHeaderProps) {
  const getProcessButtonColor = () => {
    if (processState === "SUCCESS") return "text-emerald-500";
    if (post.status === "draft" && post.hasPublicCache)
      return "text-orange-500";
    return "text-foreground hover:text-foreground/80";
  };

  const getProcessButtonText = () => {
    if (processState === "PROCESSING") return m.editor_header_processing();
    if (processState === "SUCCESS") return m.editor_header_success();
    if (post.status === "draft" && post.hasPublicCache)
      return m.editor_header_unpublish();
    return m.editor_header_publish();
  };

  if (isFlare) {
    return (
      <FlareAdminHeader
        title={post.title || m.admin_post_edit_not_found_title()}
        status={
          <span className={saveStatus === "ERROR" ? "text-destructive" : ""}>
            {saveStatus === "SAVING"
              ? m.editor_status_saving()
              : saveStatus === "ERROR"
                ? m.editor_status_save_error()
                : saveStatus === "PENDING"
                  ? m.editor_status_unsaved()
                  : m.editor_status_synced()}
          </span>
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={onPreview}
              disabled={!post.hasPublicCache}
              title={
                !post.hasPublicCache
                  ? m.editor_header_preview_unavailable()
                  : m.editor_header_preview()
              }
            >
              {m.editor_header_preview_btn()}
            </Button>
            <Button type="button" variant="outline" onClick={onOpenAi}>
              <Sparkles size={16} />
              {m.editor_header_ai_btn()}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onSave}
              disabled={
                !isSaveDirty ||
                saveStatus === "SAVING" ||
                processState !== "IDLE"
              }
            >
              {saveStatus === "SAVING" ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Save size={16} />
              )}
              {m.editor_save_now()}
            </Button>
            <Button
              type="button"
              onClick={onProcess}
              disabled={
                processState !== "IDLE" ||
                saveStatus === "SAVING" ||
                !isPostDirty ||
                (post.status === "published" && !post.publishedAt)
              }
            >
              {getProcessButtonText()}
            </Button>
          </>
        }
      />
    );
  }

  if (isFuwari) {
    const processColor =
      processState === "SUCCESS"
        ? "text-emerald-500"
        : post.status === "draft" && post.hasPublicCache
          ? "text-orange-500"
          : "text-(--fuwari-primary)";

    return (
      <header className="flex h-16 items-center justify-between gap-4 fuwari-card-base px-4 sm:px-5 fuwari-onload-animation overflow-x-auto overscroll-x-contain max-w-full">
        <div className="min-w-0 flex-1 overflow-hidden">
          <Breadcrumbs />
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <Button
            variant="ghost"
            onClick={onPreview}
            disabled={!post.hasPublicCache}
            title={
              !post.hasPublicCache
                ? m.editor_header_preview_unavailable()
                : m.editor_header_preview()
            }
            className="h-8 px-3"
          >
            {m.editor_header_preview_btn()}
          </Button>

          <Button
            variant="ghost"
            onClick={onOpenAi}
            className="h-8 px-3 gap-1.5"
            title={m.editor_ai_panel_title()}
          >
            <Sparkles size={14} strokeWidth={1.5} />
            {m.editor_header_ai_btn()}
          </Button>

          <div className="h-4 w-px bg-(--fuwari-input-border)" />

          <Button
            onClick={onProcess}
            disabled={
              processState !== "IDLE" ||
              saveStatus === "SAVING" ||
              !isPostDirty ||
              (post.status === "published" && !post.publishedAt)
            }
            variant="ghost"
            className={`h-8 px-3 ${processColor}`}
          >
            {getProcessButtonText()}
          </Button>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-4 border-b border-border/30 bg-background px-4 sm:px-6 overflow-x-auto overscroll-x-contain">
      <div className="min-w-0 flex-1 overflow-hidden">
        <Breadcrumbs />
      </div>

      <div className="flex items-center gap-4 sm:gap-6 shrink-0">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            onClick={onPreview}
            disabled={!post.hasPublicCache}
            title={
              !post.hasPublicCache
                ? m.editor_header_preview_unavailable()
                : m.editor_header_preview()
            }
            className="h-8 rounded-none px-2 text-[10px] font-mono text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground disabled:opacity-30"
          >
            <span className="mr-2 opacity-50">[</span>
            {m.editor_header_preview_btn()}
            <span className="ml-2 opacity-50">]</span>
          </Button>

          <Button
            variant="ghost"
            onClick={onOpenAi}
            className="h-8 rounded-none px-2 text-[10px] font-mono text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground"
            title={m.editor_ai_panel_title()}
          >
            <span className="mr-2 opacity-50">[</span>
            <Sparkles size={12} className="mr-2" />
            {m.editor_header_ai_btn()}
            <span className="ml-2 opacity-50">]</span>
          </Button>

          <div className="h-4 w-px bg-border/30" />

          <Button
            onClick={onProcess}
            disabled={
              processState !== "IDLE" ||
              saveStatus === "SAVING" ||
              !isPostDirty ||
              (post.status === "published" && !post.publishedAt)
            }
            variant="ghost"
            className={`
              h-8 rounded-none px-2 text-[10px] font-mono transition-colors disabled:opacity-30 hover:bg-transparent
              ${getProcessButtonColor()}
            `}
          >
            <span className="mr-2 opacity-50">[</span>
            {getProcessButtonText()}
            <span className="ml-2 opacity-50">]</span>
          </Button>
        </div>
      </div>
    </header>
  );
}

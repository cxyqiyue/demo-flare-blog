import { AvatarImage } from "@/components/ui/avatar-image";
import { ClientOnly, useSearch } from "@tanstack/react-router";
import {
  Heart,
  Loader2,
  MessageCircle,
  Pencil,
  Share2,
  Trash2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { ZoomableContentImage } from "@/components/content/zoomable-content-image";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { renderMomentReact } from "@/features/moments/components/moment-render";
import { MomentVideo } from "@/features/moments/components/moment-video";
import { useMomentManagement } from "@/features/moments/components/use-moment-management";
import type { MomentManagementCallbacks } from "@/features/moments/moment-management";
import type { MomentWithStats } from "@/features/moments/moments.schema";
import { cn, formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { CommentSection } from "../../components/comments/view/comment-section";
import { buildFlareNodeMappings } from "../../components/content/render";

// TipTap 编辑器体积大，且仅在管理员编辑动态时挂载，按需加载
const MomentEditor = lazy(() =>
  import("@/features/moments/components/moment-editor").then((mod) => ({
    default: mod.MomentEditor,
  })),
);

interface MomentCardProps extends MomentManagementCallbacks {
  moment: MomentWithStats;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  currentUserId?: string | null;
  onToggleLike: (momentId: number) => Promise<boolean>;
}

function MomentImage({ src, single }: { src: string; single: boolean }) {
  return (
    <ZoomableContentImage
      src={src}
      alt=""
      containerClassName={single ? "mx-auto w-fit" : "w-full"}
      className={cn(
        "w-full rounded-sm border border-border/40",
        single ? "h-auto max-h-[32rem] object-contain" : "h-full object-cover",
      )}
    />
  );
}

export function MomentCard({
  moment,
  isAdmin,
  isSuperAdmin,
  currentUserId,
  onToggleLike,
  onDelete,
  onUpdate,
}: MomentCardProps) {
  const search = useSearch({ strict: false });
  const [commentsOpen, setCommentsOpen] = useState(
    Boolean(search.highlightCommentId && search.momentId === moment.id),
  );
  const [liking, setLiking] = useState(false);
  const {
    canManage,
    editing,
    showDeleteModal,
    preparingAction,
    isSubmitting,
    deleting,
    editContent,
    videoUrl,
    setVideoUrl,
    prepareManagement,
    closeEdit,
    closeDelete,
    handleEditSubmit,
    handleConfirmDelete,
  } = useMomentManagement({
    moment,
    isAdmin,
    isSuperAdmin,
    currentUserId,
    onUpdate,
    onDelete,
  });
  const commentsId = "moment-comments-" + moment.id;
  useEffect(() => {
    if (search.highlightCommentId && search.momentId === moment.id)
      setCommentsOpen(true);
  }, [search.highlightCommentId, search.momentId, moment.id]);

  const isLiked = moment.isLiked;

  const handleToggleLike = async () => {
    if (liking) return;
    setLiking(true);
    try {
      await onToggleLike(moment.id);
    } finally {
      setLiking(false);
    }
  };

  const renderedContent = renderMomentReact(
    moment.content,
    buildFlareNodeMappings(),
  );

  return (
    <article
      id={`moment-${moment.id}`}
      className="flare-surface overflow-hidden scroll-mt-24"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-4 px-5 md:px-6 pt-5 md:pt-6">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-full bg-muted/40 border border-border/40 overflow-hidden flex items-center justify-center shrink-0">
            {moment.author?.image ? (
              <AvatarImage
                src={moment.author.image}
                alt={moment.author.name ?? ""}
                className="w-full h-full object-cover"
               />
            ) : (
              <span className="text-xs font-medium text-muted-foreground uppercase">
                {moment.author?.name?.slice(0, 1) || "?"}
              </span>
            )}
          </div>
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-medium text-foreground truncate">
              {moment.author?.name || m.moments_anonymous()}
            </p>
            <p className="text-xs text-muted-foreground/70">
              <ClientOnly fallback="-">
                {formatDate(moment.createdAt, { includeTime: true })}
              </ClientOnly>
            </p>
          </div>
        </div>

        {canManage && (
          <div className="flex items-center gap-1">
            {!editing && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void prepareManagement("edit")}
                disabled={
                  Boolean(preparingAction) ||
                  isSubmitting ||
                  deleting ||
                  showDeleteModal
                }
                aria-busy={preparingAction === "edit"}
                aria-label={m.announcements_actions_edit()}
                className="h-11 w-11 p-0 text-muted-foreground hover:text-foreground"
              >
                {preparingAction === "edit" ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Pencil size={14} />
                )}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void prepareManagement("delete")}
              disabled={
                Boolean(preparingAction) ||
                isSubmitting ||
                deleting ||
                showDeleteModal
              }
              aria-busy={preparingAction === "delete"}
              aria-label={m.announcements_actions_delete()}
              className="h-11 w-11 p-0 text-muted-foreground hover:text-destructive"
            >
              {preparingAction === "delete" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Trash2 size={14} />
              )}
            </Button>
          </div>
        )}
      </header>

      {/* Content / Editor */}
      {editing ? (
        <div className="px-5 md:px-6 pt-4">
          <Suspense
            fallback={
              <p role="status" className="py-4 text-sm text-muted-foreground">
                {m.posts_loading()}
              </p>
            }
          >
            <MomentEditor
              onSubmit={handleEditSubmit}
              onSaved={closeEdit}
              draftKey={videoUrl}
              isSubmitting={isSubmitting}
              initialContent={editContent}
              allowEmpty={Boolean(videoUrl.trim())}
              onCancel={closeEdit}
            />
          </Suspense>
          <label className="my-3 flex flex-col gap-2 text-sm">
            <span>{m.moments_video_input_label()}</span>
            <input
              type="url"
              value={videoUrl}
              onChange={(event) => setVideoUrl(event.target.value)}
              placeholder={m.moments_video_input_placeholder()}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-base sm:text-sm"
              aria-label={m.moments_video_input_label()}
            />
          </label>
        </div>
      ) : (
        <div className="px-5 md:px-6 pt-4">
          {renderedContent ? (
            <div className="flare-md text-sm md:text-[15px] leading-relaxed text-foreground/90">
              {renderedContent}
            </div>
          ) : !moment.videoUrl ? (
            <p className="text-sm text-muted-foreground/60 italic">
              {m.moments_empty_content()}
            </p>
          ) : null}
        </div>
      )}

      {/* Images */}
      {moment.images.length > 0 && !editing && (
        <div
          data-single={moment.images.length === 1}
          className={cn(
            "flare-moment-media px-5 md:px-6 pt-4 grid gap-2",
            moment.images.length === 1
              ? "grid-cols-1 justify-items-center"
              : moment.images.length === 2
                ? "grid-cols-1 sm:grid-cols-2"
                : "grid-cols-2 md:grid-cols-3",
          )}
        >
          {moment.images.map((src, i) => (
            <div key={i} className="min-h-0">
              <MomentImage src={src} single={moment.images.length === 1} />
            </div>
          ))}
        </div>
      )}

      {moment.videoUrl && !editing ? (
        <div className="px-5 pt-4 md:px-6">
          <MomentVideo key={moment.videoUrl} url={moment.videoUrl} />
        </div>
      ) : null}

      {/* Actions */}
      {!editing && (
        <footer className="flex flex-wrap items-center gap-2 sm:gap-4 px-5 md:px-6 pb-5 pt-4 border-t border-border/30 mt-5">
          <button
            type="button"
            onClick={handleToggleLike}
            disabled={liking}
            aria-pressed={isLiked}
            aria-label={
              isLiked
                ? m.flare_moment_unlike({ count: moment.likeCount })
                : m.flare_moment_like({ count: moment.likeCount })
            }
            className="flare-chip min-h-11 disabled:opacity-50"
          >
            {liking ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Heart
                size={14}
                className={cn(isLiked && "fill-current text-red-500")}
              />
            )}
            <span className="tabular-nums">{moment.likeCount}</span>
          </button>

          <button
            type="button"
            onClick={() => setCommentsOpen((open) => !open)}
            className="flare-chip min-h-11"
            aria-label={m.flare_moment_comments({ count: moment.commentCount })}
            aria-expanded={commentsOpen}
            aria-controls={commentsId}
            data-active={commentsOpen}
          >
            <MessageCircle size={14} />
            <span className="tabular-nums">{moment.commentCount}</span>
          </button>
          <button
            type="button"
            className="flare-chip min-h-11 ml-auto"
            onClick={async () => {
              const url = new URL(window.location.href);
              url.search = "";
              url.searchParams.set("momentId", String(moment.id));
              url.hash = `moment-${moment.id}`;
              try {
                if (navigator.share)
                  await navigator.share({
                    title: moment.author?.name ?? m.moments_title(),
                    url: url.href,
                  });
                else {
                  await navigator.clipboard.writeText(url.href);
                  toast.success(m.post_share_success());
                }
              } catch (error) {
                if (
                  !(
                    error instanceof DOMException && error.name === "AbortError"
                  )
                )
                  toast.error(m.post_share_error());
              }
            }}
          >
            <Share2 size={14} />
            {m.post_share()}
          </button>
        </footer>
      )}

      {/* Comments */}
      <div
        id={commentsId}
        hidden={!commentsOpen || editing}
        className="border-t border-border/30 px-5 md:px-6 py-5 bg-background/20"
      >
        {commentsOpen && !editing ? (
          <CommentSection momentId={moment.id} />
        ) : null}
      </div>

      <ConfirmationModal
        isOpen={showDeleteModal}
        onClose={closeDelete}
        onConfirm={handleConfirmDelete}
        title={m.moments_delete_confirm_title()}
        message={m.moments_delete_confirm_message()}
        confirmLabel={m.moments_delete_confirm_btn()}
        isDanger
        isLoading={deleting}
      />
    </article>
  );
}

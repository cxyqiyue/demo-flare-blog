import { ClientOnly, useSearch } from "@tanstack/react-router";
import { Heart, Loader2, MessageCircle, Pencil, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { ZoomableContentImage } from "@/components/content/zoomable-content-image";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { renderMomentReact } from "@/features/moments/components/moment-render";
import { MomentVideo } from "@/features/moments/components/moment-video";
import { MomentVideoField } from "@/features/moments/components/moment-video-field";
import { useMomentManagement } from "@/features/moments/components/use-moment-management";
import type { MomentManagementCallbacks } from "@/features/moments/moment-management";
import type { MomentWithStats } from "@/features/moments/moments.schema";
import { cn, formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { FuwariCommentSection } from "../../components/comments/view/comment-section";
import { buildFuwariNodeMappings } from "../../components/content/render";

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
  useEffect(() => {
    if (search.highlightCommentId && search.momentId === moment.id)
      setCommentsOpen(true);
  }, [search.highlightCommentId, search.momentId, moment.id]);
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

  return (
    <article
      id={`moment-${moment.id}`}
      className="fuwari-card-base scroll-mt-24 p-6 md:p-8"
    >
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-muted/30 border border-border/20 overflow-hidden flex items-center justify-center">
            {moment.author?.image ? (
              <img
                src={moment.author.image}
                alt={moment.author.name ?? ""}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-[10px] font-mono text-muted-foreground uppercase">
                {moment.author?.name?.slice(0, 1) || "?"}
              </span>
            )}
          </div>
          <div className="space-y-0.5">
            <p className="text-sm font-bold fuwari-text-90 transition-colors">
              {moment.author?.name || m.moments_anonymous()}
            </p>
            <p className="text-[10px] font-mono fuwari-text-30 transition-colors uppercase tracking-widest">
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
                className="h-auto p-1 fuwari-text-30 hover:text-foreground bg-transparent hover:bg-transparent"
              >
                <Pencil size={14} />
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
              className="h-auto p-1 fuwari-text-30 hover:text-red-500 bg-transparent hover:bg-transparent"
            >
              <Trash2 size={14} />
            </Button>
          </div>
        )}
      </header>

      {/* Content / Editor */}
      {editing ? (
        <div className="mt-5">
          <Suspense fallback={null}>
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
          <MomentVideoField value={videoUrl} onChange={setVideoUrl} />
        </div>
      ) : (
        <>
          {moment.content ? (
            <div className="fuwari-custom-md mt-5 text-sm leading-relaxed fuwari-text-70 transition-colors">
              {renderMomentReact(moment.content, buildFuwariNodeMappings())}
            </div>
          ) : null}
        </>
      )}

      {/* Images */}
      {moment.images.length > 0 && !editing && (
        <div
          className={cn(
            "mt-5 grid gap-3",
            moment.images.length === 1
              ? "grid-cols-1"
              : moment.images.length === 2
                ? "grid-cols-2"
                : "grid-cols-2 md:grid-cols-3",
          )}
        >
          {moment.images.map((src, i) => (
            <div
              key={i}
              className={cn(
                "min-h-0",
                moment.images.length === 1 && "flex justify-center",
              )}
            >
              <ZoomableContentImage
                src={src}
                alt=""
                containerClassName={
                  moment.images.length === 1 ? "mx-auto w-fit" : "w-full"
                }
                className={cn(
                  "block rounded-xl border border-border/30",
                  moment.images.length === 1
                    ? "mx-auto h-auto max-h-[32rem] w-auto max-w-full object-contain"
                    : "h-full w-full object-cover",
                )}
              />
            </div>
          ))}
        </div>
      )}

      {moment.videoUrl ? (
        <div className="mt-5">
          <MomentVideo key={moment.videoUrl} url={moment.videoUrl} />
        </div>
      ) : null}

      {/* Actions */}
      {!editing && (
        <footer className="mt-6 flex items-center gap-6 pt-5 border-t border-border/20">
          <button
            type="button"
            onClick={handleToggleLike}
            disabled={liking}
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest fuwari-text-40 hover:fuwari-text-90 transition-colors disabled:opacity-50"
          >
            {liking ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Heart
                size={14}
                className={cn(isLiked && "fill-current text-red-500")}
              />
            )}
            {moment.likeCount}
          </button>

          <button
            type="button"
            onClick={() => setCommentsOpen((open) => !open)}
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest fuwari-text-40 hover:fuwari-text-90 transition-colors disabled:opacity-50"
          >
            <MessageCircle size={14} />
            {moment.commentCount}
          </button>
        </footer>
      )}

      {commentsOpen && !editing && (
        <div className="mt-5 pt-5 border-t border-border/20">
          <FuwariCommentSection momentId={moment.id} />
        </div>
      )}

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

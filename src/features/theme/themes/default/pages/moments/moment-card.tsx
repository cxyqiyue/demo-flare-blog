import { ClientOnly, useSearch } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import { Heart, Loader2, MessageCircle, Pencil, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { ZoomableContentImage } from "@/components/content/zoomable-content-image";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { buildMomentEditorContent } from "@/features/moments/utils/moment-images";
import { collectImageUrls } from "@/features/moments/components/moment-editor-config";
import { MomentVideo } from "@/features/moments/components/moment-video";
import { MomentVideoField } from "@/features/moments/components/moment-video-field";
import type { MomentWithStats } from "@/features/moments/moments.schema";
import { MomentVideoUrlSchema } from "@/features/moments/moments.schema";
import { cn, formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { renderCommentReact } from "../../components/comments/view/comment-render";
import { CommentSection } from "../../components/comments/view/comment-section";

// TipTap 编辑器体积大，且仅在管理员编辑动态时挂载，按需加载
const MomentEditor = lazy(() =>
  import("@/features/moments/components/moment-editor").then((mod) => ({
    default: mod.MomentEditor,
  })),
);

interface MomentCardProps {
  moment: MomentWithStats;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  currentUserId?: string | null;
  onToggleLike: (momentId: number) => Promise<boolean>;
  onDelete: (id: number) => Promise<boolean>;
  onUpdate: (
    id: number,
    content: JSONContent,
    images: string[],
    videoUrl?: string | null,
  ) => Promise<boolean>;
}

function MomentImage({ src, single }: { src: string; single: boolean }) {
  return (
    <ZoomableContentImage
      src={src}
      alt=""
      containerClassName={single ? "mx-auto w-fit" : "w-full"}
      className={cn(
        "block rounded-sm border border-border/40",
        single
          ? "mx-auto h-auto max-h-[32rem] w-auto max-w-full object-contain"
          : "h-full w-full object-cover",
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
  useEffect(() => {
    if (search.highlightCommentId && search.momentId === moment.id)
      setCommentsOpen(true);
  }, [search.highlightCommentId, search.momentId, moment.id]);
  const [liking, setLiking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [editing, setEditing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [videoUrl, setVideoUrl] = useState(moment.videoUrl ?? "");

  // 超管可管理所有动态；普通管理员仅可管理自己发布的动态
  const canManage =
    isAdmin && (isSuperAdmin || moment.authorUserId === currentUserId);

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

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(moment.id);
    } finally {
      setDeleting(false);
      setShowDeleteModal(false);
    }
  };

  const handleEditSubmit = async (content: JSONContent): Promise<boolean> => {
    if (isSubmitting) return false;
    const parsed = MomentVideoUrlSchema.safeParse(videoUrl.trim() || null);
    if (!parsed.success) {
      toast.error(m.moments_video_invalid_url());
      return false;
    }
    const images = collectImageUrls(content);
    setIsSubmitting(true);
    try {
      return await onUpdate(moment.id, content, images, parsed.data);
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderedContent = renderCommentReact(moment.content, {
    zoomableImages: true,
  });

  return (
    <article
      id={`moment-${moment.id}`}
      className="group scroll-mt-24 border border-border/20 bg-background/50 transition-colors hover:border-border/40"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-4 px-6 pt-6">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-full bg-muted/30 border border-border/20 overflow-hidden flex items-center justify-center">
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
            <p className="text-xs font-medium text-foreground tracking-wide">
              {moment.author?.name || m.moments_anonymous()}
            </p>
            <p className="text-[9px] font-mono text-muted-foreground/40 uppercase tracking-widest">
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
                onClick={() => {
                  setVideoUrl(moment.videoUrl ?? "");
                  setEditing(true);
                }}
                className="h-auto p-1 text-muted-foreground/40 hover:text-foreground bg-transparent hover:bg-transparent"
              >
                <Pencil size={14} />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowDeleteModal(true)}
              className="h-auto p-1 text-muted-foreground/40 hover:text-destructive bg-transparent hover:bg-transparent"
            >
              <Trash2 size={14} />
            </Button>
          </div>
        )}
      </header>

      {/* Content / Editor */}
      {editing ? (
        <div className="px-6 pt-4">
          <Suspense fallback={null}>
            <MomentEditor
              onSubmit={handleEditSubmit}
              onSaved={() => setEditing(false)}
              draftKey={videoUrl}
              isSubmitting={isSubmitting}
              initialContent={buildMomentEditorContent(
                moment.content,
                moment.images,
              )}
              allowEmpty={Boolean(videoUrl.trim())}
              onCancel={() => setEditing(false)}
            />
          </Suspense>
          <MomentVideoField value={videoUrl} onChange={setVideoUrl} />
        </div>
      ) : (
        <div className="px-6 pt-4">
          {renderedContent ? (
            <div className="default-md text-sm leading-relaxed text-foreground/90 font-light">
              {renderedContent}
            </div>
          ) : !moment.videoUrl ? (
            <p className="text-sm text-muted-foreground/50 font-light italic">
              {m.moments_empty_content()}
            </p>
          ) : null}
        </div>
      )}

      {/* Images */}
      {moment.images.length > 0 && !editing && (
        <div
          className={cn(
            "px-6 pt-4 grid gap-2",
            moment.images.length === 1
              ? "grid-cols-1"
              : moment.images.length === 2
                ? "grid-cols-1 sm:grid-cols-2"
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
              <MomentImage src={src} single={moment.images.length === 1} />
            </div>
          ))}
        </div>
      )}

      {moment.videoUrl && !editing ? (
        <div className="px-6 pt-4">
          <MomentVideo key={moment.videoUrl} url={moment.videoUrl} />
        </div>
      ) : null}

      {/* Actions */}
      {!editing && (
        <footer className="flex items-center gap-6 px-6 pb-5 pt-5 border-t border-border/10 mt-5">
          <button
            type="button"
            onClick={handleToggleLike}
            disabled={liking}
            className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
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
            className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
          >
            <MessageCircle size={14} />
            {moment.commentCount}
          </button>
        </footer>
      )}

      {/* Comments */}
      {commentsOpen && !editing && (
        <div className="border-t border-border/10 px-6 py-5">
          <CommentSection momentId={moment.id} />
        </div>
      )}

      <ConfirmationModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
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

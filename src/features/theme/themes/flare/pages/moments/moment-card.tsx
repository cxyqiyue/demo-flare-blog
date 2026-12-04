import { ClientOnly, useSearch } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import {
  Heart,
  Loader2,
  MessageCircle,
  Pencil,
  Share2,
  Trash2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ZoomableContentImage } from "@/components/content/zoomable-content-image";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { collectImageUrls } from "@/features/moments/components/moment-editor-config";
import { MomentVideo } from "@/features/moments/components/moment-video";
import type { MomentWithStats } from "@/features/moments/moments.schema";
import { MomentVideoUrlSchema } from "@/features/moments/moments.schema";
import { buildMomentEditorContent } from "@/features/moments/utils/moment-images";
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
  onDelete: (id: number, saveToken: string) => Promise<boolean>;
  onUpdate: (
    id: number,
    content: JSONContent,
    images: string[],
    videoUrl: string | null,
    saveToken: string,
  ) => Promise<boolean>;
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
  const [deleting, setDeleting] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editToken, setEditToken] = useState<string>();
  const [deleteToken, setDeleteToken] = useState<string>();
  const [preparingAction, setPreparingAction] = useState<
    "edit" | "delete" | null
  >(null);
  const baselineRequestRef = useRef(0);
  const baselinePendingRef = useRef(false);
  const [editContent, setEditContent] = useState(() =>
    buildMomentEditorContent(moment.content, moment.images),
  );
  const commentsId = "moment-comments-" + moment.id;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [videoUrl, setVideoUrl] = useState(moment.videoUrl ?? "");
  useEffect(() => {
    if (search.highlightCommentId && search.momentId === moment.id)
      setCommentsOpen(true);
  }, [search.highlightCommentId, search.momentId, moment.id]);

  // 超管可管理所有动态；普通管理员仅可管理自己发布的动态
  const canManage =
    isAdmin &&
    (isSuperAdmin ||
      Boolean(currentUserId && moment.authorUserId === currentUserId));

  const managementRef = useRef({
    canManage,
    isSuperAdmin,
    currentUserId,
    momentId: moment.id,
  });
  managementRef.current = {
    canManage,
    isSuperAdmin,
    currentUserId,
    momentId: moment.id,
  };

  useEffect(() => {
    baselineRequestRef.current += 1;
    baselinePendingRef.current = false;
    setPreparingAction(null);
    setEditing(false);
    setShowDeleteModal(false);
    setEditToken(undefined);
    setDeleteToken(undefined);
    return () => {
      baselineRequestRef.current += 1;
      baselinePendingRef.current = false;
    };
  }, [canManage, currentUserId, isSuperAdmin, moment.id, moment.authorUserId]);

  const prepareManagement = async (action: "edit" | "delete") => {
    if (!canManage || baselinePendingRef.current || deleting || isSubmitting)
      return;
    baselinePendingRef.current = true;
    const request = ++baselineRequestRef.current;
    setPreparingAction(action);
    try {
      const { getMomentForEditFn } = await import(
        "@/features/moments/api/moments.admin.api"
      );
      const result = await getMomentForEditFn({ data: { id: moment.id } });
      const current = managementRef.current;
      if (
        request !== baselineRequestRef.current ||
        !current.canManage ||
        current.currentUserId !== currentUserId ||
        current.momentId !== moment.id
      )
        return;
      const baseline = result.data;
      if (
        result.error ||
        !baseline ||
        baseline.id !== moment.id ||
        !baseline.saveToken?.trim() ||
        (!current.isSuperAdmin &&
          baseline.authorUserId !== current.currentUserId)
      ) {
        toast.error(m.error_retry_failed());
        return;
      }
      if (action === "edit") {
        setVideoUrl(baseline.videoUrl ?? "");
        setEditContent(
          buildMomentEditorContent(baseline.content, baseline.images),
        );
        setEditToken(baseline.saveToken);
        setEditing(true);
      } else {
        setDeleteToken(baseline.saveToken);
        setShowDeleteModal(true);
      }
    } catch {
      if (request === baselineRequestRef.current)
        toast.error(m.error_retry_failed());
    } finally {
      if (request === baselineRequestRef.current) {
        baselinePendingRef.current = false;
        setPreparingAction(null);
      }
    }
  };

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
    if (deleting || !canManage || !deleteToken) return;
    setDeleting(true);
    try {
      if (await onDelete(moment.id, deleteToken)) setShowDeleteModal(false);
    } catch {
      toast.error(m.error_retry_failed());
    } finally {
      setDeleting(false);
    }
  };

  const handleEditSubmit = async (content: JSONContent): Promise<boolean> => {
    if (isSubmitting || !canManage || !editToken) return false;
    const parsed = MomentVideoUrlSchema.safeParse(videoUrl.trim() || null);
    if (!parsed.success) {
      toast.error(m.moments_video_invalid_url());
      return false;
    }
    const images = collectImageUrls(content);
    setIsSubmitting(true);
    try {
      return await onUpdate(
        moment.id,
        content,
        images,
        parsed.data ?? null,
        editToken,
      );
    } catch {
      toast.error(m.error_retry_failed());
      return false;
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
      className="flare-surface overflow-hidden scroll-mt-24"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-4 px-5 md:px-6 pt-5 md:pt-6">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-full bg-muted/40 border border-border/40 overflow-hidden flex items-center justify-center shrink-0">
            {moment.author?.image ? (
              <img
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
                disabled={Boolean(preparingAction) || isSubmitting || deleting}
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
              onSaved={() => setEditing(false)}
              draftKey={videoUrl}
              isSubmitting={isSubmitting}
              initialContent={editContent}
              allowEmpty={Boolean(videoUrl.trim())}
              onCancel={() => setEditing(false)}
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

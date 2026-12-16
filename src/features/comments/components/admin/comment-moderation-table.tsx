import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import {
  AlertTriangle,
  Check,
  Loader2,
  MessageSquareOff,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AdminPagination } from "@/components/admin/admin-pagination";
import { useAdminBatchSelection } from "@/components/admin/use-admin-batch-selection";
import { AvatarImage } from "@/components/ui/avatar-image";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { ExpandableContent } from "@/features/theme/themes/default/components/comments/view/expandable-content";
import { FlareAdminState } from "@/features/theme/themes/flare/components/admin/page";
import type { CommentStatus } from "@/lib/db/schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { useAdminComments } from "../../hooks/use-comments";
import { allCommentsQuery, COMMENTS_KEYS } from "../../queries";
import { CommentModerationActions } from "./comment-moderation-actions";
import { UserHoverCard } from "./user-hover-card";

interface CommentModerationTableProps {
  status?: CommentStatus;
  postId?: number;
  userName?: string;
  page?: number;
}

const PAGE_SIZE = 20;
const routeApi = getRouteApi("/admin/comments/");

export const CommentModerationTable = ({
  status,
  postId,
  userName,
  page = 1,
}: CommentModerationTableProps) => {
  const navigate = routeApi.useNavigate();
  const {
    data: response,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery(
    allCommentsQuery({
      status,
      postId,
      userId: undefined, // userId is replaced by userName search
      userName,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    }),
  );

  const {
    selectedIds,
    allSelected,
    setSelectedIds,
    handleSelectAll,
    handleSelectOne,
    isBatchPending,
    runSelectedBatch,
  } = useAdminBatchSelection(
    JSON.stringify([status, postId, userName, page]),
    response?.items.map((item) => item.id) ?? [],
  );
  const { moderateAsync } = useAdminComments({ batch: true });
  const queryClient = useQueryClient();
  const [batchTarget, setBatchTarget] = useState<"approve" | "trash" | null>(
    null,
  );

  const handleBatchApprove = async () => {
    const batch = runSelectedBatch((id) =>
      moderateAsync({ data: { id, status: "published" } }),
    );
    if (!batch) return;
    const toastId = toast.loading(
      m.comments_batch_approve_loading({ count: selectedIds.size }),
    );
    const result = await batch;
    if (result.failedIds.length) {
      toast.error(m.comments_batch_partial_fail(), { id: toastId });
    } else {
      toast.success(m.comments_batch_approve_success(), { id: toastId });
    }
    queryClient.invalidateQueries({ queryKey: COMMENTS_KEYS.all });
  };

  const handleBatchTrash = async () => {
    const batch = runSelectedBatch((id) =>
      moderateAsync({ data: { id, status: "deleted" } }),
    );
    if (!batch) return;
    const toastId = toast.loading(
      m.comments_batch_trash_loading({ count: selectedIds.size }),
    );
    const result = await batch;
    if (result.failedIds.length) {
      toast.error(m.comments_batch_partial_fail(), { id: toastId });
    } else {
      toast.success(m.comments_batch_trash_success(), { id: toastId });
    }
    queryClient.invalidateQueries({ queryKey: COMMENTS_KEYS.all });
  };

  if (isFuwari) {
    return (
      <FuwariCommentModerationTable
        isLoading={isLoading}
        isError={isError}
        isBatchPending={isBatchPending}
        response={response}
        selectedIds={selectedIds}
        setSelectedIds={setSelectedIds}
        handleSelectAll={handleSelectAll}
        handleSelectOne={handleSelectOne}
        handleBatchApprove={handleBatchApprove}
        handleBatchTrash={handleBatchTrash}
        page={page}
      />
    );
  }

  if (isFlare && isLoading)
    return <FlareAdminState busy title={m.media_grid_loading()} />;
  if (isFlare && isError && !response?.items.length)
    return (
      <FlareAdminState
        error
        title={m.comments_admin_load_fail()}
        action={
          <Button
            variant="outline"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            {m.error_retry()}
          </Button>
        }
      />
    );

  if (isLoading) {
    return (
      <div className="py-24 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError && !isFlare) {
    return (
      <div className="py-24 flex flex-col items-center justify-center text-muted-foreground font-serif italic gap-4 border-t border-border">
        <AlertTriangle size={40} strokeWidth={1} className="opacity-30" />
        <p>{m.comments_admin_load_fail()}</p>
      </div>
    );
  }

  if (!response || response.items.length === 0) {
    return (
      <>
        {isFlare ? (
          <FlareAdminState
            title={m.comments_empty()}
            action={
              <Button
                variant="outline"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                {m.error_retry()}
              </Button>
            }
          />
        ) : (
          <div className="py-24 flex flex-col items-center justify-center text-muted-foreground font-serif italic gap-4 border-t border-border">
            <MessageSquareOff
              size={40}
              strokeWidth={1}
              className="opacity-20"
            />
            <p>{m.comments_empty()}</p>
          </div>
        )}
        <AdminPagination
          disabled={isBatchPending}
          currentPage={page}
          totalPages={Math.ceil((response?.total ?? 0) / PAGE_SIZE)}
          totalItems={response?.total ?? 0}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={0}
          onPageChange={(nextPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: nextPage,
              })) as never,
            })
          }
        />
      </>
    );
  }

  const totalPages = Math.ceil(response.total / PAGE_SIZE);

  if (isFlare) {
    return (
      <div className="space-y-4">
        {isError ? (
          <FlareAdminState
            error
            title={m.comments_admin_load_fail()}
            action={
              <Button
                variant="outline"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                {m.error_retry()}
              </Button>
            }
          />
        ) : null}
        <div className="flare-admin-batch-bar flex min-w-0 flex-wrap items-center gap-2">
          <label className="mr-auto flex min-w-0 flex-1 basis-full items-center gap-2 text-sm sm:basis-auto">
            <Checkbox
              disabled={isBatchPending}
              checked={allSelected}
              onCheckedChange={handleSelectAll}
              aria-label={m.comments_batch_selected({
                count: response.items.length,
              })}
            />
            {selectedIds.size
              ? m.comments_batch_selected({ count: selectedIds.size })
              : m.admin_items_count({ count: response.total })}
          </label>
          {selectedIds.size ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBatchPending}
                onClick={() => setBatchTarget("approve")}
              >
                {m.comments_batch_approve()}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBatchPending}
                onClick={() => setBatchTarget("trash")}
              >
                {m.comments_batch_trash()}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isBatchPending}
                onClick={() => setSelectedIds(new Set())}
              >
                {m.comments_batch_cancel()}
              </Button>
            </>
          ) : null}
        </div>
        <div className="flare-admin-list">
          {response.items.map((comment) => (
            <article
              key={comment.id}
              data-selected={selectedIds.has(comment.id)}
              className="flare-admin-list-row grid min-w-0 gap-3 lg:grid-cols-[12rem_minmax(0,1fr)_auto]"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-3 lg:content-start">
                <Checkbox
                  disabled={isBatchPending}
                  checked={selectedIds.has(comment.id)}
                  onCheckedChange={() => handleSelectOne(comment.id)}
                  aria-label={`${m.comments_th_content()} #${comment.id}`}
                />
                <span className="mr-auto min-w-0 break-words text-sm font-semibold">
                  {comment.userId && comment.user ? (
                    <UserHoverCard
                      user={{
                        id: comment.userId,
                        name: comment.user.name,
                        image: comment.user.image || null,
                      }}
                    >
                      <button
                        type="button"
                        className="break-all text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {comment.user.name}
                      </button>
                    </UserHoverCard>
                  ) : (
                    comment.user?.name || m.comments_item_unknown_user()
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(comment.createdAt)}
                </span>
                <FlareStatusBadge status={comment.status} />
              </div>
              <div className="min-w-0 space-y-2">
                <ExpandableContent
                  content={comment.content as JSONContent}
                  maxLines={3}
                  className="break-words text-sm leading-6"
                />
                <div className="min-w-0 flex flex-col gap-1 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                  {comment.post ? (
                    <Link
                      to="/post/$slug"
                      params={{ slug: comment.post.slug || "" }}
                      hash={`comment-${comment.id}`}
                      search={{
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                    >
                      {m.comments_jump_to()} {comment.post.title}
                    </Link>
                  ) : null}
                  {comment.moment ? (
                    <Link
                      to="/moments"
                      hash={`comment-${comment.id}`}
                      search={{
                        momentId: comment.moment.id,
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                    >
                      {m.comments_jump_to()}{" "}
                      {m.comments_moment_notification_title()}
                    </Link>
                  ) : null}
                  {comment.about ? (
                    <Link
                      to="/about"
                      hash={`comment-${comment.id}`}
                      search={{
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                    >
                      {m.comments_jump_to()} {m.comments_about_target()}
                    </Link>
                  ) : null}
                  {comment.replyToUser ? (
                    <span className="break-words [overflow-wrap:anywhere]">
                      {m.comments_reply_to()} @{comment.replyToUser.name}
                    </span>
                  ) : null}
                  {comment.aiReason ? (
                    <span className="break-words text-orange-600 dark:text-orange-400 [overflow-wrap:anywhere]">
                      {m.comments_ai_flag({ reason: comment.aiReason })}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex min-w-0 flex-wrap items-start justify-start gap-2 sm:justify-end">
                <CommentModerationActions
                  disabled={isBatchPending}
                  commentId={comment.id}
                  status={comment.status}
                />
              </div>
            </article>
          ))}
        </div>
        <ConfirmationModal
          isOpen={batchTarget !== null}
          onClose={() => {
            if (!isBatchPending) setBatchTarget(null);
          }}
          onConfirm={async () => {
            if (isBatchPending) return;
            if (batchTarget === "approve") await handleBatchApprove();
            else if (batchTarget === "trash") await handleBatchTrash();
            setBatchTarget(null);
          }}
          title={
            batchTarget === "approve"
              ? m.comments_batch_approve()
              : m.comments_batch_trash()
          }
          message={
            batchTarget === "approve"
              ? m.comments_batch_approve_confirm({ count: selectedIds.size })
              : m.comments_batch_trash_confirm({ count: selectedIds.size })
          }
          isDanger={batchTarget === "trash"}
          isLoading={isBatchPending}
        />
        <AdminPagination
          disabled={isBatchPending}
          currentPage={page}
          totalPages={totalPages}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={response.items.length}
          onPageChange={(nextPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: nextPage,
              })) as never,
            })
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Batch Actions Toolbar */}
      {selectedIds.size > 0 && (
        <div className="sticky top-4 z-40 flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-background border border-border/30 shadow-none animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="flex items-center gap-6">
            <span className="text-[10px] font-mono font-medium uppercase tracking-[0.2em]">
              {m.comments_batch_selected({ count: selectedIds.size })}
            </span>
            <button
              disabled={isBatchPending}
              onClick={() => setSelectedIds(new Set())}
              className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
            >
              [ {m.comments_batch_cancel()} ]
            </button>
          </div>
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              disabled={isBatchPending}
              onClick={handleBatchApprove}
              className="h-8 px-4 rounded-none bg-foreground text-background hover:bg-foreground/90 transition-all font-mono text-[10px] uppercase tracking-widest"
            >
              [ {m.comments_batch_approve()} ]
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={isBatchPending}
              onClick={handleBatchTrash}
              className="h-8 px-4 rounded-none border-border/50 hover:bg-red-500/10 hover:text-red-500 transition-all font-mono text-[10px] uppercase tracking-widest"
            >
              [ {m.comments_batch_trash()} ]
            </Button>
          </div>
        </div>
      )}

      {/* List Header (Desktop) */}
      <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-2 border-b border-border/30 items-center bg-muted/5">
        <div className="col-span-1 flex justify-center">
          <Checkbox
            aria-label={m.comments_batch_selected({
              count: response.items.length,
            })}
            disabled={isBatchPending}
            checked={allSelected}
            onCheckedChange={handleSelectAll}
            className="rounded-none border-border/50 data-[state=checked]:bg-foreground data-[state=checked]:text-background"
          />
        </div>
        <div className="col-span-2 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.comments_th_author()}
        </div>
        <div className="col-span-1"></div>
        <div className="col-span-5 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.comments_th_content()}
        </div>
        <div className="col-span-1 text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.comments_th_status()}
        </div>
        <div className="col-span-2 text-right text-[9px] font-mono uppercase tracking-[0.2em] text-muted-foreground">
          {m.comments_th_actions()}
        </div>
      </div>

      {/* Comments List */}
      <div className="divide-y divide-border/30">
        {response.items.map((comment) => (
          <div
            key={comment.id}
            className={`
              group transition-all duration-500
              ${selectedIds.has(comment.id) ? "bg-muted/30" : "hover:bg-muted/10"}
            `}
          >
            {/* Desktop Item */}
            <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-6 items-start hover:bg-accent/5 transition-colors">
              <div className="col-span-1 flex justify-center pt-1">
                <Checkbox
                  aria-label={`${m.comments_th_content()} #${comment.id}`}
                  disabled={isBatchPending}
                  checked={selectedIds.has(comment.id)}
                  onCheckedChange={() => handleSelectOne(comment.id)}
                  className="rounded-none border-border/50 data-[state=checked]:bg-foreground data-[state=checked]:text-background"
                />
              </div>

              {/* Author Info */}
              <div className="col-span-2 space-y-3">
                {comment.userId && comment.user ? (
                  <UserHoverCard
                    user={{
                      id: comment.userId,
                      name: comment.user.name,
                      image: comment.user.image || null,
                    }}
                  >
                    <button
                      type="button"
                      aria-label={comment.user.name}
                      className="flex w-full items-center gap-3 cursor-pointer group/user overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    >
                      <span className="w-8 h-8 rounded-none bg-muted/20 flex items-center justify-center border border-border/30 shrink-0">
                        {comment.user.image ? (
                          <AvatarImage
                            src={comment.user.image}
                            className="w-full h-full object-cover"
                            alt={comment.user.name}
                          />
                        ) : (
                          <span className="text-[10px] font-mono">
                            {comment.user.name.slice(0, 1)}
                          </span>
                        )}
                      </span>
                      <span className="block min-w-0 space-y-0.5">
                        <span className="block text-xs font-serif font-medium truncate group-hover/user:text-foreground transition-colors">
                          {comment.user.name}
                        </span>
                        <span className="block text-[9px] font-mono text-muted-foreground uppercase tracking-widest">
                          {formatDate(comment.createdAt).split(" ")[0]}
                        </span>
                      </span>
                    </button>
                  </UserHoverCard>
                ) : (
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className="w-8 h-8 rounded-none bg-muted/20 flex items-center justify-center border border-border/30 shrink-0">
                      <span className="text-[10px] font-mono">?</span>
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-serif font-medium truncate text-muted-foreground">
                        {m.comments_item_unknown_user()}
                      </div>
                      <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-widest">
                        {formatDate(comment.createdAt).split(" ")[0]}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="col-span-1"></div>

              {/* Content & Context */}
              <div className="col-span-5 space-y-4">
                <div className="relative">
                  <ExpandableContent
                    content={comment.content as JSONContent}
                    maxLines={3}
                    className="text-sm font-serif leading-relaxed text-foreground/80 tracking-wide"
                  />
                </div>

                {/* Context & Meta */}
                <div className="flex flex-col gap-2 border-l border-border/50 pl-4 py-1">
                  {comment.post && (
                    <Link
                      to="/post/$slug"
                      params={{ slug: comment.post.slug || "" }}
                      hash={`comment-${comment.id}`}
                      search={{
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                      className="text-[10px] font-mono text-muted-foreground hover:text-foreground transition-all flex items-center gap-2 group/post"
                    >
                      <span className="opacity-30 group-hover/post:opacity-100 transition-opacity">
                        {m.comments_jump_to()}
                      </span>
                      <span className="truncate max-w-50">
                        {comment.post.title}
                      </span>
                    </Link>
                  )}
                  {comment.moment && (
                    <Link
                      to="/moments"
                      hash={`comment-${comment.id}`}
                      search={{
                        momentId: comment.moment.id,
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                      className="text-[10px] font-mono text-muted-foreground hover:text-foreground transition-all flex items-center gap-2 group/moment"
                    >
                      <span className="opacity-30 group-hover/moment:opacity-100 transition-opacity">
                        {m.comments_jump_to()}
                      </span>
                      <span>{m.comments_moment_notification_title()}</span>
                    </Link>
                  )}
                  {comment.about && (
                    <Link
                      to="/about"
                      hash={`comment-${comment.id}`}
                      search={{
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                      className="text-[10px] font-mono text-muted-foreground hover:text-foreground transition-all flex items-center gap-2 group/about"
                    >
                      <span className="opacity-30 group-hover/about:opacity-100 transition-opacity">
                        {m.comments_jump_to()}
                      </span>
                      <span>{m.comments_about_target()}</span>
                    </Link>
                  )}
                  {comment.replyToUser && (
                    <div className="text-[10px] font-mono text-muted-foreground flex items-center gap-2">
                      <span className="opacity-30">
                        {m.comments_reply_to()}
                      </span>
                      <span>@{comment.replyToUser.name}</span>
                    </div>
                  )}
                  {comment.aiReason && (
                    <div className="text-[10px] font-mono text-orange-500 flex items-center gap-2 px-2 py-0.5 border border-orange-500/20 bg-orange-500/5 self-start">
                      <AlertTriangle size={10} />
                      <span>
                        {m.comments_ai_flag({ reason: comment.aiReason })}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Status */}
              <div className="col-span-1 pt-1">
                <StatusBadge status={comment.status} />
              </div>

              {/* Actions */}
              <div className="col-span-2 flex justify-end">
                <CommentModerationActions
                  disabled={isBatchPending}
                  commentId={comment.id}
                  status={comment.status}
                />
              </div>
            </div>

            {/* Mobile Item */}
            <div className="md:hidden p-6 space-y-6">
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-4">
                  <Checkbox
                    aria-label={`${m.comments_th_content()} #${comment.id}`}
                    disabled={isBatchPending}
                    checked={selectedIds.has(comment.id)}
                    onCheckedChange={() => handleSelectOne(comment.id)}
                    className="rounded-none border-border"
                  />
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-none bg-muted flex items-center justify-center border border-border shrink-0">
                      {comment.user?.image ? (
                        <AvatarImage
                          src={comment.user.image}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] font-mono">
                          {comment.user?.name.slice(0, 1)}
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-bold font-serif tracking-tight">
                        {comment.user?.name}
                      </div>
                      <div className="text-[9px] font-mono text-muted-foreground uppercase">
                        {formatDate(comment.createdAt).split(" ")[0]}
                      </div>
                    </div>
                  </div>
                </div>
                <StatusBadge status={comment.status} />
              </div>

              <ExpandableContent
                content={comment.content as JSONContent}
                maxLines={3}
                className="text-sm leading-relaxed"
              />

              <div className="flex flex-col gap-2 text-[10px] font-mono text-muted-foreground bg-muted/20 p-3">
                {comment.post && (
                  <Link
                    to="/post/$slug"
                    params={{ slug: comment.post.slug || "" }}
                    hash={`comment-${comment.id}`}
                    search={{
                      highlightCommentId: comment.id,
                      rootId: comment.rootId || undefined,
                    }}
                    className="truncate hover:text-foreground transition-colors"
                  >
                    <span className="opacity-40">{m.comments_jump_to()}</span>
                    {comment.post.title}
                  </Link>
                )}
                {comment.moment && (
                  <Link
                    to="/moments"
                    hash={`comment-${comment.id}`}
                    search={{
                      momentId: comment.moment.id,
                      highlightCommentId: comment.id,
                      rootId: comment.rootId || undefined,
                    }}
                    className="truncate hover:text-foreground transition-colors"
                  >
                    <span className="opacity-40">{m.comments_jump_to()}</span>
                    {m.comments_moment_notification_title()}
                  </Link>
                )}
                {comment.about && (
                  <Link
                    to="/about"
                    hash={`comment-${comment.id}`}
                    search={{
                      highlightCommentId: comment.id,
                      rootId: comment.rootId || undefined,
                    }}
                    className="truncate hover:text-foreground transition-colors"
                  >
                    <span className="opacity-40">{m.comments_jump_to()}</span>
                    {m.comments_about_target()}
                  </Link>
                )}
                {comment.replyToUser && (
                  <div>
                    <span className="opacity-40">{m.comments_reply_to()}</span>@
                    {comment.replyToUser.name}
                  </div>
                )}
                {comment.aiReason && (
                  <div className="text-[10px] font-serif italic text-orange-600/80 flex items-center gap-2 pt-1">
                    <AlertTriangle size={10} />
                    <span>{comment.aiReason}</span>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-4 border-t border-border/30">
                <CommentModerationActions
                  disabled={isBatchPending}
                  commentId={comment.id}
                  status={comment.status}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Pagination Container */}
      <div className="pt-12 px-2 border-t border-border/30">
        <AdminPagination
          disabled={isBatchPending}
          currentPage={page}
          totalPages={totalPages}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={response.items.length}
          onPageChange={(newPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: newPage,
              })) as never,
            })
          }
        />
      </div>
    </div>
  );
};

function FlareStatusBadge({ status }: { status: CommentStatus }) {
  const labels: Record<CommentStatus, string> = {
    published: m.comments_status_published(),
    pending: m.comments_status_pending(),
    verifying: m.comments_status_verifying(),
    blocked: m.comments_status_blocked(),
    deleted: m.comments_status_deleted(),
  };
  const styles: Record<CommentStatus, string> = {
    published: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    pending: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
    verifying: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
    blocked: "bg-red-500/10 text-red-700 dark:text-red-400",
    deleted: "bg-muted text-muted-foreground",
  };

  return (
    <span
      className={`inline-flex max-w-full items-center rounded-full px-2.5 py-1 text-xs font-medium leading-5 ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}

const StatusBadge = ({ status }: { status: string }) => {
  const labels: Record<string, string> = {
    published: m.comments_status_published(),
    pending: m.comments_status_pending(),
    verifying: m.comments_status_verifying(),
    blocked: m.comments_status_blocked(),
    deleted: m.comments_status_deleted(),
  };

  const styles: Record<string, string> = {
    published: "text-foreground",
    pending: "text-amber-500",
    verifying: "text-blue-500",
    blocked: "text-red-500",
    deleted: "text-muted-foreground",
  };

  return (
    <div
      className={`font-mono text-[9px] uppercase tracking-widest ${styles[status] || ""}`}
    >
      [{labels[status] || status}]
    </div>
  );
};

interface FuwariCommentModerationTableProps {
  isLoading: boolean;
  isError: boolean;
  isBatchPending: boolean;
  response: FuwariCommentsResponse | undefined;
  selectedIds: Set<number>;
  setSelectedIds: (s: Set<number>) => void;
  handleSelectAll: (checked: boolean | "indeterminate") => void;
  handleSelectOne: (id: number) => void;
  handleBatchApprove: () => Promise<void>;
  handleBatchTrash: () => Promise<void>;
  page: number;
}

type FuwariCommentItem = {
  id: number;
  content: JSONContent | null;
  createdAt: string | Date;
  status: CommentStatus;
  rootId: number | null | undefined;
  userId: string | null;
  user?: { name: string; image?: string | null } | null;
  post?: { slug?: string | null; title?: string } | null;
  moment?: { id: number } | null;
  about?: { id: number } | null;
  replyToUser?: { name?: string } | null;
  aiReason?: string | null;
};

type FuwariCommentsResponse = { items: FuwariCommentItem[]; total: number };

function FuwariStatusBadge({ status }: { status: CommentStatus }) {
  const labels: Record<CommentStatus, string> = {
    published: m.comments_status_published(),
    pending: m.comments_status_pending(),
    verifying: m.comments_status_verifying(),
    blocked: m.comments_status_blocked(),
    deleted: m.comments_status_deleted(),
  };

  const styles: Record<CommentStatus, string> = {
    published: "bg-(--fuwari-primary)/10 text-(--fuwari-primary)",
    pending: "bg-amber-500/10 text-amber-800 dark:text-amber-400",
    verifying: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    blocked: "bg-red-500/10 text-red-700 dark:text-red-400",
    deleted: "bg-(--fuwari-btn-regular-bg) fuwari-text-50",
  };

  return (
    <span
      className={`inline-flex items-center rounded-lg px-2.5 py-1 text-[11px] font-bold ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}

function FuwariCommentModerationTable({
  isLoading,
  isError,
  isBatchPending,
  response,
  selectedIds,
  setSelectedIds,
  handleSelectAll,
  handleSelectOne,
  handleBatchApprove,
  handleBatchTrash,
  page,
}: FuwariCommentModerationTableProps) {
  const navigate = routeApi.useNavigate();

  if (isLoading) {
    return (
      <div className="fuwari-card-base p-16 flex items-center justify-center">
        <Loader2 size={22} className="animate-spin fuwari-text-50" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="fuwari-card-base p-16 flex flex-col items-center justify-center gap-4">
        <AlertTriangle size={36} strokeWidth={1} className="fuwari-text-30" />
        <p className="text-sm fuwari-text-50">{m.comments_admin_load_fail()}</p>
      </div>
    );
  }

  if (!response || response.items.length === 0) {
    return (
      <>
        <div className="fuwari-card-base p-16 flex flex-col items-center justify-center gap-4">
          <MessageSquareOff
            size={36}
            strokeWidth={1}
            className="fuwari-text-30"
          />
          <p className="text-sm fuwari-text-50">{m.comments_empty()}</p>
        </div>
        <AdminPagination
          disabled={isBatchPending}
          currentPage={page}
          totalPages={Math.ceil((response?.total ?? 0) / PAGE_SIZE)}
          totalItems={response?.total ?? 0}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={0}
          onPageChange={(nextPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: nextPage,
              })) as never,
            })
          }
        />
      </>
    );
  }

  const allSelected =
    response.items.length > 0 &&
    response.items.every((item) => selectedIds.has(item.id));
  const totalPages = Math.ceil(response.total / PAGE_SIZE);

  return (
    <div className="space-y-6 fuwari-onload-animation">
      {/* Batch Actions Toolbar */}
      {selectedIds.size > 0 && (
        <div className="fuwari-card-base p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="flex items-center gap-6">
            <span className="text-sm font-bold fuwari-text-75">
              {m.comments_batch_selected({ count: selectedIds.size })}
            </span>
            <button
              disabled={isBatchPending}
              onClick={() => setSelectedIds(new Set())}
              className="text-xs fuwari-text-50 hover:text-(--fuwari-primary) transition-colors"
            >
              {m.comments_batch_cancel()}
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <Button
              size="sm"
              disabled={isBatchPending}
              onClick={handleBatchApprove}
              className="h-9 px-4 rounded-xl text-sm font-bold active:scale-95 transition-all flex items-center gap-1.5"
            >
              <Check size={14} strokeWidth={2} />
              {m.comments_batch_approve()}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={isBatchPending}
              onClick={handleBatchTrash}
              className="h-9 px-4 rounded-xl text-sm font-medium text-red-500 bg-red-500/5 border-red-500/20 hover:bg-red-500/10 hover:text-red-500 active:scale-95 transition-all flex items-center gap-1.5"
            >
              <Trash2 size={14} strokeWidth={1.5} />
              {m.comments_batch_trash()}
            </Button>
          </div>
        </div>
      )}

      {/* Table Card */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6">
        {/* List Header (Desktop) */}
        <div className="hidden md:grid grid-cols-12 gap-4 px-1 py-3 items-center border-b border-(--fuwari-input-border)">
          <div className="col-span-1 flex justify-center">
            <Checkbox
              aria-label={m.comments_batch_selected({
                count: response.items.length,
              })}
              disabled={isBatchPending}
              checked={allSelected}
              onCheckedChange={handleSelectAll}
            />
          </div>
          <div className="col-span-2 text-xs fuwari-text-50 font-bold">
            {m.comments_th_author()}
          </div>
          <div className="col-span-1"></div>
          <div className="col-span-5 text-xs fuwari-text-50 font-bold">
            {m.comments_th_content()}
          </div>
          <div className="col-span-1 text-xs fuwari-text-50 font-bold">
            {m.comments_th_status()}
          </div>
          <div className="col-span-2 text-right text-xs fuwari-text-50 font-bold">
            {m.comments_th_actions()}
          </div>
        </div>

        {/* Comments List */}
        <div className="divide-y divide-(--fuwari-input-border)">
          {response.items.map((comment) => (
            <div
              key={comment.id}
              className={`transition-colors ${
                selectedIds.has(comment.id)
                  ? "bg-(--fuwari-primary)/5"
                  : "hover:bg-(--fuwari-btn-regular-bg)"
              }`}
            >
              {/* Desktop Item */}
              <div className="hidden md:grid grid-cols-12 gap-4 px-1 py-5 items-start">
                <div className="col-span-1 flex justify-center pt-1">
                  <Checkbox
                    aria-label={`${m.comments_th_content()} #${comment.id}`}
                    disabled={isBatchPending}
                    checked={selectedIds.has(comment.id)}
                    onCheckedChange={() => handleSelectOne(comment.id)}
                  />
                </div>

                {/* Author Info */}
                <div className="col-span-2 space-y-3">
                  {comment.userId && comment.user ? (
                    <UserHoverCard
                      user={{
                        id: comment.userId,
                        name: comment.user.name,
                        image: comment.user.image || null,
                      }}
                    >
                      <button
                        type="button"
                        aria-label={comment.user.name}
                        className="flex w-full items-center gap-3 cursor-pointer group/user overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <span className="w-9 h-9 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center overflow-hidden shrink-0">
                          {comment.user.image ? (
                            <AvatarImage
                              src={comment.user.image}
                              className="w-full h-full object-cover"
                              alt={comment.user.name}
                            />
                          ) : (
                            <span className="text-xs font-bold fuwari-text-50">
                              {comment.user.name.slice(0, 1)}
                            </span>
                          )}
                        </span>
                        <span className="block min-w-0 space-y-0.5">
                          <span className="block text-sm font-bold fuwari-text-90 truncate group-hover/user:text-(--fuwari-primary) transition-colors">
                            {comment.user.name}
                          </span>
                          <span className="block text-xs fuwari-text-75">
                            {formatDate(comment.createdAt).split(" ")[0]}
                          </span>
                        </span>
                      </button>
                    </UserHoverCard>
                  ) : (
                    <div className="flex items-center gap-3 overflow-hidden">
                      <div className="w-9 h-9 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center shrink-0">
                        <span className="text-xs font-bold fuwari-text-50">
                          ?
                        </span>
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-bold fuwari-text-50 truncate">
                          {m.comments_item_unknown_user()}
                        </div>
                        <div className="text-xs fuwari-text-75">
                          {formatDate(comment.createdAt).split(" ")[0]}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="col-span-1"></div>

                {/* Content & Context */}
                <div className="col-span-5 space-y-4">
                  <ExpandableContent
                    content={comment.content}
                    maxLines={3}
                    className="text-sm fuwari-text-75 leading-relaxed"
                  />

                  <div className="flex flex-col gap-2 border-l-2 border-(--fuwari-input-border) pl-4 py-1">
                    {comment.post && (
                      <Link
                        to="/post/$slug"
                        params={{ slug: comment.post.slug || "" }}
                        hash={`comment-${comment.id}`}
                        search={{
                          highlightCommentId: comment.id,
                          rootId: comment.rootId || undefined,
                        }}
                        className="text-xs fuwari-text-50 hover:text-(--fuwari-primary) transition-colors flex items-center gap-2 group/post"
                      >
                        <span>{m.comments_jump_to()}</span>
                        <span className="truncate max-w-50">
                          {comment.post.title}
                        </span>
                      </Link>
                    )}
                    {comment.moment && (
                      <Link
                        to="/moments"
                        hash={`comment-${comment.id}`}
                        search={{
                          momentId: comment.moment.id,
                          highlightCommentId: comment.id,
                          rootId: comment.rootId || undefined,
                        }}
                        className="text-xs fuwari-text-50 hover:text-(--fuwari-primary) transition-colors flex items-center gap-2 group/moment"
                      >
                        <span>{m.comments_jump_to()}</span>
                        <span>{m.comments_moment_notification_title()}</span>
                      </Link>
                    )}
                    {comment.about && (
                      <Link
                        to="/about"
                        hash={`comment-${comment.id}`}
                        search={{
                          highlightCommentId: comment.id,
                          rootId: comment.rootId || undefined,
                        }}
                        className="text-xs fuwari-text-50 hover:text-(--fuwari-primary) transition-colors flex items-center gap-2 group/about"
                      >
                        <span>{m.comments_jump_to()}</span>
                        <span>{m.comments_about_target()}</span>
                      </Link>
                    )}
                    {comment.replyToUser && (
                      <div className="text-xs fuwari-text-50 flex items-center gap-2">
                        <span>{m.comments_reply_to()}</span>
                        <span>@{comment.replyToUser.name}</span>
                      </div>
                    )}
                    {comment.aiReason && (
                      <div className="text-xs text-orange-600 dark:text-orange-400 bg-orange-500/5 flex items-center gap-2 px-2.5 py-1.5 rounded-lg w-fit">
                        <AlertTriangle size={12} strokeWidth={1.5} />
                        <span>
                          {m.comments_ai_flag({ reason: comment.aiReason })}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Status */}
                <div className="col-span-1 pt-1">
                  <FuwariStatusBadge status={comment.status} />
                </div>

                {/* Actions */}
                <div className="col-span-2 flex justify-end">
                  <CommentModerationActions
                    disabled={isBatchPending}
                    commentId={comment.id}
                    status={comment.status}
                  />
                </div>
              </div>

              {/* Mobile Item */}
              <div className="md:hidden p-4 space-y-4">
                <div className="flex justify-between items-start">
                  <div className="flex items-center gap-4">
                    <Checkbox
                      aria-label={`${m.comments_th_content()} #${comment.id}`}
                      disabled={isBatchPending}
                      checked={selectedIds.has(comment.id)}
                      onCheckedChange={() => handleSelectOne(comment.id)}
                    />
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center overflow-hidden shrink-0">
                        {comment.user?.image ? (
                          <AvatarImage
                            src={comment.user.image}
                            className="w-full h-full object-cover"
                            alt={comment.user?.name}
                          />
                        ) : (
                          <span className="text-xs font-bold fuwari-text-50">
                            {comment.user?.name.slice(0, 1)}
                          </span>
                        )}
                      </div>
                      <div>
                        <div className="text-sm font-bold fuwari-text-90">
                          {comment.user?.name}
                        </div>
                        <div className="text-xs fuwari-text-75">
                          {formatDate(comment.createdAt).split(" ")[0]}
                        </div>
                      </div>
                    </div>
                  </div>
                  <FuwariStatusBadge status={comment.status} />
                </div>

                <ExpandableContent
                  content={comment.content}
                  maxLines={3}
                  className="text-sm fuwari-text-75 leading-relaxed"
                />

                <div className="flex flex-col gap-2 text-xs fuwari-text-50 bg-(--fuwari-btn-regular-bg)/40 p-3 rounded-lg">
                  {comment.post && (
                    <Link
                      to="/post/$slug"
                      params={{ slug: comment.post.slug || "" }}
                      hash={`comment-${comment.id}`}
                      search={{
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                      className="truncate hover:text-(--fuwari-primary) transition-colors"
                    >
                      <span>{m.comments_jump_to()}</span>
                      {comment.post.title}
                    </Link>
                  )}
                  {comment.moment && (
                    <Link
                      to="/moments"
                      hash={`comment-${comment.id}`}
                      search={{
                        momentId: comment.moment.id,
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                      className="truncate hover:text-(--fuwari-primary) transition-colors"
                    >
                      <span>{m.comments_jump_to()}</span>
                      {m.comments_moment_notification_title()}
                    </Link>
                  )}
                  {comment.about && (
                    <Link
                      to="/about"
                      hash={`comment-${comment.id}`}
                      search={{
                        highlightCommentId: comment.id,
                        rootId: comment.rootId || undefined,
                      }}
                      className="truncate hover:text-(--fuwari-primary) transition-colors"
                    >
                      <span>{m.comments_jump_to()}</span>
                      {m.comments_about_target()}
                    </Link>
                  )}
                  {comment.replyToUser && (
                    <div>
                      <span>{m.comments_reply_to()}</span>@
                      {comment.replyToUser.name}
                    </div>
                  )}
                  {comment.aiReason && (
                    <div className="text-orange-600 dark:text-orange-400 flex items-center gap-2 pt-1">
                      <AlertTriangle size={12} strokeWidth={1.5} />
                      <span>{comment.aiReason}</span>
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-3 border-t border-(--fuwari-input-border)">
                  <CommentModerationActions
                    disabled={isBatchPending}
                    commentId={comment.id}
                    status={comment.status}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pagination */}
      <div className="px-1">
        <AdminPagination
          disabled={isBatchPending}
          currentPage={page}
          totalPages={totalPages}
          totalItems={response.total}
          itemsPerPage={PAGE_SIZE}
          currentPageItemCount={response.items.length}
          onPageChange={(newPage) =>
            navigate({
              search: ((prev: Record<string, unknown>) => ({
                ...prev,
                page: newPage,
              })) as never,
            })
          }
        />
      </div>
    </div>
  );
}

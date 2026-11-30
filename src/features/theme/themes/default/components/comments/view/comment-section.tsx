import { useInfiniteQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import type { JSONContent } from "@tiptap/react";
import { LogIn } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { useComments } from "@/features/comments/hooks/use-comments";
import {
  type CommentTargetInput,
  rootCommentsByTargetInfiniteQuery,
} from "@/features/comments/queries";
import { authClient } from "@/lib/auth/auth.client";
import { preferredScrollBehavior } from "@/lib/scroll-behavior";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { CommentEditor } from "./comment-editor";
import { CommentList } from "./comment-list";
import { CommentSectionSkeleton } from "./comment-section-skeleton";

interface CommentSectionProps {
  postId?: number;
  momentId?: number;
  aboutArticleId?: number;
  className?: string;
}

export const CommentSection = ({
  postId,
  momentId,
  aboutArticleId,
  className,
}: CommentSectionProps) => {
  const { data: session } = authClient.useSession();
  const target: CommentTargetInput =
    aboutArticleId != null
      ? { aboutArticleId }
      : momentId != null
        ? { momentId }
        : { postId };
  const { rootId, highlightCommentId } = useRouterState({
    select: (state) =>
      (state.location.search as {
        rootId?: number;
        highlightCommentId?: number;
      }) ?? {},
  });
  const {
    data,
    isLoading,
    isError,
    isFetching,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    ...rootCommentsByTargetInfiniteQuery(target, session?.user.id),
    enabled: !!session,
  });

  const rootComments = data?.pages.flatMap((page) => page.items) ?? [];
  const totalCount = data?.pages[0]?.total ?? 0;

  const { createComment, deleteComment, isCreating, isDeleting } =
    useComments(target);

  const [replyTarget, setReplyTarget] = useState<{
    rootId: number;
    commentId: number;
    userName: string;
    sessionId: number;
  } | null>(null);
  const replySessionRef = useRef(0);

  const [commentToDelete, setCommentToDelete] = useState<number | null>(null);

  const handleCreateComment = async (
    content: JSONContent,
  ): Promise<boolean> => {
    const result = await createComment({
      data: {
        ...target,
        content,
      },
    });
    // 返回成功与否：编辑器仅在成功时清空内容，失败保留以便重试
    return !result?.error;
  };

  const handleCreateReply = async (content: JSONContent): Promise<boolean> => {
    const targetReply = replyTarget;
    if (!targetReply) return false;
    const sessionAtStart = targetReply.sessionId;
    const result = await createComment({
      data: {
        ...target,
        content,
        rootId: targetReply.rootId,
        replyToCommentId: targetReply.commentId,
      },
    });
    if (result?.error || sessionAtStart !== replySessionRef.current)
      return false;
    // The editor clears only the submitted draft; keep newer text mounted.
    return true;
  };

  const handleReply = (rootId: number, commentId: number, userName: string) => {
    const nextSession = replySessionRef.current + 1;
    replySessionRef.current = nextSession;
    setReplyTarget({ rootId, commentId, userName, sessionId: nextSession });
  };

  const handleCancelReply = () => {
    replySessionRef.current += 1;
    setReplyTarget(null);
  };

  const handleDelete = async () => {
    if (commentToDelete) {
      await deleteComment({ data: { id: commentToDelete } });
      setCommentToDelete(null);
    }
  };

  /* New Enhancement: Handle Anchor Navigation for CSR */
  useEffect(() => {
    if (isLoading || !data) return;

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const cancelRetry = () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      timeoutId = null;
    };
    const handleAnchor = () => {
      cancelRetry();
      const match = /^#comment-(\d+)$/.exec(window.location.hash);
      if (!match) return;
      const commentId = Number(match[1]);
      if (!Number.isSafeInteger(commentId) || commentId <= 0) return;
      let retries = 0;
      const attemptScroll = () => {
        timeoutId = null;
        const element = document.getElementById(`comment-${commentId}`);
        if (element) {
          element.scrollIntoView({
            behavior: preferredScrollBehavior(),
            block: "center",
          });
        } else if (retries < 20) {
          retries++;
          timeoutId = setTimeout(attemptScroll, 200);
        }
      };
      attemptScroll();
    };

    handleAnchor();
    window.addEventListener("hashchange", handleAnchor);
    return () => {
      window.removeEventListener("hashchange", handleAnchor);
      cancelRetry();
    };
  }, [isLoading, data]);

  if (session && isLoading && !data && !isError) {
    return <CommentSectionSkeleton className={className} />;
  }

  return (
    <section
      className={cn(
        "space-y-12 mt-24 pt-12 border-t border-border/20 animate-in fade-in duration-700",
        className,
      )}
    >
      <header className="flex items-center justify-between">
        <div className="space-y-2">
          <p className="text-xl font-serif font-medium text-foreground">
            {m.comments_count({ count: totalCount })}
          </p>
        </div>
      </header>

      {session && isError && (
        <div
          role="alert"
          aria-busy={isFetching}
          className="flex items-center justify-between gap-4 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-muted-foreground"
        >
          <span>{m.comments_load_failed()}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {m.error_retry()}
          </Button>
        </div>
      )}

      {/* Main Editor */}
      {session ? (
        <div className="space-y-6">
          <CommentEditor
            onSubmit={handleCreateComment}
            isSubmitting={isCreating && !replyTarget}
          />
        </div>
      ) : (
        <div className="py-12 flex flex-col items-center justify-center gap-4 text-center">
          <p className="text-xs font-mono text-muted-foreground/60 tracking-wider">
            {m.comments_join_discussion()}
          </p>
          <Link to="/login">
            <Button
              variant="outline"
              className="h-10 px-6 text-[10px] uppercase tracking-[0.25em] font-bold border-border/40 bg-transparent hover:bg-foreground hover:text-background transition-all"
            >
              <LogIn size={12} className="mr-2.5 opacity-70" />
              {m.comments_login()}
            </Button>
          </Link>
        </div>
      )}

      {/* Comments List — 仅登录后可见；未登录访客完全封锁评论区内容 */}
      {session && data && (
        <>
          <CommentList
            rootComments={rootComments}
            target={target}
            onReply={handleReply}
            onDelete={(id) => setCommentToDelete(id)}
            replyTarget={replyTarget}
            onCancelReply={handleCancelReply}
            onSubmitReply={handleCreateReply}
            isSubmittingReply={isCreating}
            initialExpandedRootId={rootId}
            highlightCommentId={highlightCommentId}
          />

          {/* Load More Root Comments */}
          {hasNextPage && (
            <div className="flex justify-center pt-8">
              <Button
                variant="outline"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                className="px-8 py-5 text-[10px] uppercase tracking-[0.2em] font-bold border-border hover:bg-foreground hover:text-background transition-all"
              >
                {isFetchingNextPage
                  ? m.comments_loading()
                  : m.comments_load_more()}
              </Button>
            </div>
          )}
        </>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmationModal
        isOpen={!!commentToDelete}
        onClose={() => setCommentToDelete(null)}
        onConfirm={handleDelete}
        title={m.comments_delete_title()}
        message={m.comments_delete_desc()}
        confirmLabel={m.comments_delete_confirm()}
        isDanger={true}
        isLoading={isDeleting}
      />
    </section>
  );
};

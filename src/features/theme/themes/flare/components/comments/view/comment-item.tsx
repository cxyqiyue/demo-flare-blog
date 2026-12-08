import { AvatarImage } from "@/components/ui/avatar-image";
import { ClientOnly } from "@tanstack/react-router";
import { memo, useMemo } from "react";
import { Button } from "@/components/ui/button";
import type { CommentWithUser } from "@/features/comments/comments.schema";
import { authClient } from "@/lib/auth/auth.client";
import { cn, formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { ExpandableContent } from "./expandable-content";

interface CommentItemProps {
  comment: CommentWithUser;
  onReply?: (rootId: number, commentId: number, userName: string) => void;
  onDelete?: (commentId: number) => void;
  isReply?: boolean;
  replyToName?: string | null;
  highlightCommentId?: number;
  className?: string; // Added prop
}

export const CommentItem = memo(
  ({
    comment,
    onReply,
    onDelete,
    isReply,
    replyToName,
    highlightCommentId,
    className,
  }: CommentItemProps) => {
    const isHighlighted = highlightCommentId === comment.id;

    const { data: session } = authClient.useSession();

    const isAuthor = session?.user.id === comment.userId;
    const isAdmin = session?.user.role === "admin";
    const isBlogger = comment.user?.role === "admin";

    const renderedContent = useMemo(() => {
      if (comment.status === "deleted") {
        return (
          <p className="text-sm italic text-muted-foreground py-1">
            {m.comments_item_deleted_content()}
          </p>
        );
      }
      return (
        <ExpandableContent
          content={comment.content}
          className="py-1 text-sm/relaxed text-foreground/90 font-sans"
          maxLines={6}
        />
      );
    }, [comment.content, comment.status]);

    return (
      <div
        id={`comment-${comment.id}`}
        className={cn(
          "group flex gap-3 md:gap-5 py-6 md:py-8 scroll-mt-32 transition-colors duration-500",
          isReply
            ? "ml-3 pl-3 border-l border-border/10 md:ml-8 md:pl-8 md:border-l-0"
            : "border-b border-border/10",
          isHighlighted && "bg-muted/5 -mx-4 px-4 rounded-xl",
          className,
        )}
      >
        {/* Avatar - Minimalist Text or Image */}
        <div className="shrink-0 pt-1">
          <div className="w-8 h-8 rounded-full bg-muted/30 overflow-hidden flex items-center justify-center border border-border/20">
            {comment.status === "deleted" ? (
              <span className="text-sm font-sans text-muted-foreground normal-case opacity-30">
                X
              </span>
            ) : comment.user?.image ? (
              <AvatarImage
                src={comment.user.image}
                alt={comment.user.name ?? m.comments_item_anonymous()}
                className="w-full h-full object-cover"
               />
            ) : (
              <span className="text-sm font-sans text-muted-foreground normal-case">
                {comment.user?.name?.slice(0, 1) || "?"}
              </span>
            )}
          </div>
        </div>

        {/* Main Content */}
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-foreground tracking-wide">
                {comment.status === "deleted"
                  ? m.comments_item_deleted_author()
                  : comment.user?.name || m.comments_item_anonymous()}
              </span>
              {isBlogger && comment.status !== "deleted" && (
                <span className="text-sm font-sans text-muted-foreground normal-case tracking-normal border border-border/30 px-1 rounded-lg">
                  {m.comments_item_blogger()}
                </span>
              )}

              {isAuthor &&
                (comment.status === "verifying" ||
                  comment.status === "pending") && (
                  <span className="text-sm font-sans normal-case tracking-normal border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 px-1 rounded-[1px]">
                    {m.comments_item_moderating()}
                  </span>
                )}

              {isReply && replyToName && (
                <span className="text-sm text-muted-foreground font-sans">
                  {m.comments_item_reply_to({
                    name:
                      comment.status === "deleted"
                        ? m.comments_item_unknown()
                        : replyToName,
                  })}
                </span>
              )}
            </div>
            <span className="text-sm font-sans text-muted-foreground normal-case tracking-normal">
              <ClientOnly fallback="-">
                {formatDate(comment.createdAt, { includeTime: true })}
              </ClientOnly>
            </span>
          </div>

          {renderedContent}

          {comment.status !== "deleted" && (
            <div className="flex items-center gap-4 pt-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const rootId = comment.rootId ?? comment.id;
                  onReply?.(
                    rootId,
                    comment.id,
                    comment.user?.name || m.comments_item_unknown_user(),
                  );
                }}
                className="h-auto p-0 text-sm normal-case tracking-normal font-bold text-muted-foreground hover:text-foreground bg-transparent hover:bg-transparent"
              >
                {m.comments_item_reply()}
              </Button>

              {(isAuthor || isAdmin) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onDelete?.(comment.id)}
                  className="h-auto p-0 text-sm normal-case tracking-normal font-bold text-muted-foreground hover:text-destructive bg-transparent hover:bg-transparent"
                >
                  {m.comments_item_delete()}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);

CommentItem.displayName = "CommentItem";

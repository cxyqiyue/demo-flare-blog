import type { JSONContent } from "@tiptap/react";
import clsx from "clsx";
import { m } from "@/paraglide/messages";
import { LazyCommentEditor as CommentEditor } from "./lazy-comment-editor";

interface CommentReplyFormProps {
  parentUserName: string;
  onSubmit: (content: JSONContent) => Promise<boolean | undefined>;
  isSubmitting: boolean;
  onCancel: () => void;
  className?: string;
}

export const CommentReplyForm = ({
  parentUserName,
  onSubmit,
  isSubmitting,
  onCancel,
  className,
}: CommentReplyFormProps) => {
  return (
    <div
      className={clsx(
        "mt-4 animate-in fade-in slide-in-from-top-2 duration-300",
        className,
      )}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className="text-sm font-sans text-muted-foreground normal-case tracking-normal">
          {m.comments_item_reply()}
        </span>
        <span className="text-sm font-medium text-primary">
          @{parentUserName}
        </span>
      </div>
      <CommentEditor
        onSubmit={onSubmit}
        isSubmitting={isSubmitting}
        autoFocus
        onCancel={onCancel}
        submitLabel={m.comments_editor_submit_reply()}
      />
    </div>
  );
};

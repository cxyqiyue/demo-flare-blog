import { type ComponentProps, lazy, Suspense } from "react";
import { m } from "@/paraglide/messages";
import type { CommentEditor } from "./comment-editor";

const Editor = lazy(() =>
  import("./comment-editor").then(({ CommentEditor }) => ({
    default: CommentEditor,
  })),
);

export function LazyCommentEditor(props: ComponentProps<typeof CommentEditor>) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          aria-busy="true"
          className="rounded-2xl border border-border bg-card px-4 py-8 text-sm text-muted-foreground"
        >
          {m.comments_loading()}
        </div>
      }
    >
      <Editor {...props} />
    </Suspense>
  );
}

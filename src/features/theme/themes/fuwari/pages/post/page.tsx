import { Link } from "@tanstack/react-router";
import { Clock, FileText, Pencil } from "lucide-react";
import { Suspense, useRef } from "react";
import { PostGateShell } from "@/features/posts/components/post-gate-shell";
import type { PostPageProps } from "@/features/theme/contract/pages";
import { ReadingProgress } from "@/features/theme/reading-progress";
import { FuwariCommentSection } from "@/features/theme/themes/fuwari/components/comments/view/comment-section";
import { ContentRenderer } from "@/features/theme/themes/fuwari/components/content/content-renderer";
import { authClient } from "@/lib/auth/auth.client";
import { m } from "@/paraglide/messages";
import { PostMeta } from "./components/post-meta";
import {
  PostNavigation,
  PostNavigationSkeleton,
} from "./components/post-navigation";
import { PostSummary } from "./components/post-summary";
import { RelatedPosts, RelatedPostsSkeleton } from "./components/related-posts";
import TableOfContents from "./components/table-of-contents";
import { TocDrawer } from "./components/toc-drawer";

export function PostPage({ post, hideAdminEdit }: PostPageProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { data: session } = authClient.useSession();
  // Approximate word count
  const wordCount = post.readTimeInMinutes * 300;

  return (
    <div className="relative flex flex-col rounded-(--fuwari-radius-large) py-1 md:py-0 md:bg-transparent gap-4 mb-4 w-full">
      {/* Table Of Contents (Desktop Floating Right) */}
      <div
        className="hidden 2xl:block absolute top-0 h-full pl-4"
        style={{
          right: "calc(var(--fuwari-toc-width) * -1)",
          width: "max(var(--fuwari-toc-width), 0px)",
        }}
      >
        <TableOfContents headers={post.toc ?? []} card />
      </div>

      {/* Table Of Contents (Floating Button + Drawer, below 2xl) */}
      <TocDrawer headers={post.toc ?? []} />

      {/* Main Post Container */}
      <div className="fuwari-card-base z-10 px-6 md:px-9 pt-6 pb-4 relative w-full fuwari-onload-animation">
        {/* Word count and reading time */}
        <div className="flex flex-row flex-wrap fuwari-text-30 gap-5 mb-3 transition">
          <div className="flex flex-row items-center">
            <div className="transition h-6 w-6 rounded-md bg-black/5 dark:bg-white/10 fuwari-text-50 flex items-center justify-center mr-2">
              <FileText strokeWidth={1.5} size={16} />
            </div>
            <div className="text-sm">
              {m.post_word_count({ count: wordCount })}
            </div>
          </div>
          <div className="flex flex-row items-center">
            <div className="transition h-6 w-6 rounded-md bg-black/5 dark:bg-white/10 fuwari-text-50 flex items-center justify-center mr-2">
              <Clock strokeWidth={1.5} size={16} />
            </div>
            <div className="text-sm">
              {m.read_time({ count: post.readTimeInMinutes })}
            </div>
          </div>
          {session?.user.role === "admin" && !hideAdminEdit && (
            <Link
              to="/admin/posts/edit/$id"
              params={{ id: String(post.id) }}
              className="flex flex-row items-center fuwari-text-30 hover:fuwari-text-90 transition animate-in fade-in duration-500"
            >
              <div className="transition h-6 w-6 rounded-md bg-black/5 dark:bg-white/10 fuwari-text-50 flex items-center justify-center mr-2">
                <Pencil strokeWidth={1.5} size={16} />
              </div>
              <div className="text-sm">{m.post_edit()}</div>
            </Link>
          )}
        </div>

        {/* Title */}
        <div className="relative">
          <h1
            className="transition w-full block font-bold mb-3
              text-3xl md:text-[2.25rem]/[2.75rem]
              fuwari-text-90
              md:before:w-1 before:h-5 before:rounded-md before:bg-(--fuwari-primary)
              before:absolute before:top-3 before:-left-4.5"
            style={{ viewTransitionName: `post-title-${post.slug}` }}
          >
            {post.title}
          </h1>
        </div>

        {/* Metadata */}
        <div>
          <PostMeta post={post} className="mb-5" />
        </div>

        {/* Summary */}
        <PostSummary summary={post.summary} />

        {/* Markdown Content */}
        <div
          ref={bodyRef}
          className="mb-6 prose dark:prose-invert prose-base max-w-none! fuwari-custom-md"
        >
          <ContentRenderer content={post.contentJson} />
        </div>

        {/* End of Content Notice */}
        <div className="my-8 flex items-center justify-center w-full">
          <div className="h-px w-full bg-linear-to-r from-transparent via-(--fuwari-meta-divider) to-transparent opacity-20" />
          <span className="mx-4 text-sm font-mono tracking-widest text-(--fuwari-meta-divider) opacity-50 whitespace-nowrap">
            END
          </span>
          <div className="h-px w-full bg-linear-to-r from-(--fuwari-meta-divider) via-transparent to-transparent opacity-20" />
        </div>
      </div>

      {/* Prev/Next buttons */}
      <Suspense fallback={<PostNavigationSkeleton />}>
        <PostNavigation slug={post.slug} />
      </Suspense>

      {/* Related Posts */}
      <Suspense fallback={<RelatedPostsSkeleton />}>
        <RelatedPosts slug={post.slug} />
      </Suspense>

      {/* Comments Section */}
      <div
        className="fuwari-card-base p-6 fuwari-onload-animation"
        style={{ animationDelay: "450ms" }}
      >
        <FuwariCommentSection postId={post.id} />
      </div>

      <ReadingProgress
        key={post.slug}
        bodyRef={bodyRef}
        enabled={!post.gate && !hideAdminEdit}
      />
      {/* 受限文章门禁：未解锁时以毛玻璃遮罩覆盖全页，不泄露正文 */}
      <PostGateShell post={post} />
    </div>
  );
}

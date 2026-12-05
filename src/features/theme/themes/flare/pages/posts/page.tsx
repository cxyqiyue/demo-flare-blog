import { Link } from "@tanstack/react-router";
import { ArrowDown, FolderOpen, Hash, RotateCw, X } from "lucide-react";
import { useMemo } from "react";
import type { PostsPageProps } from "@/features/theme/contract/pages";
import { m } from "@/paraglide/messages";
import { CollapsibleChips } from "../../components/collapsible-chips";
import { PageHeading } from "../../components/page-heading";
import { PostCover } from "../../components/post-cover";
import { PostDate } from "../../components/post-date";

export function PostsPage({
  posts,
  tags,
  categories,
  selectedTag,
  selectedCategory,
  onTagClick,
  onCategoryClick,
  onClearFilters,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
}: PostsPageProps) {
  const years = useMemo(() => {
    const groups = new Map<string, typeof posts>();
    const sorted = [...posts].sort(
      (a, b) =>
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
    );
    for (const post of sorted) {
      const date = post.publishedAt;
      const year =
        date && !Number.isNaN(date.getTime())
          ? String(date.getUTCFullYear())
          : "—";
      const group = groups.get(year) ?? [];
      group.push(post);
      groups.set(year, group);
    }
    return [...groups.entries()];
  }, [posts]);
  const availableCategories = (categories ?? []).filter(
    (category) => category.postCount > 0,
  );
  const hasFilters = Boolean(selectedCategory || selectedTag);
  const hasCategoryChoices =
    availableCategories.length > 0 && !!onCategoryClick;

  return (
    <div className="flare-enter flare-archive flex w-full flex-col gap-4">
      <div className="flare-surface flare-collection-header">
        <PageHeading
          title={m.nav_posts()}
          description={m.flare_posts_description()}
          actions={
            <span className="flare-count">
              {m.flare_posts_loaded_count({ count: posts.length })}
            </span>
          }
        />
      </div>
      {hasCategoryChoices || tags.length > 0 || hasFilters ? (
        <section
          className="flare-surface space-y-4 p-4 sm:p-6"
          aria-label={m.flare_posts_filters()}
        >
          {hasCategoryChoices ? (
            <div role="group" aria-label={m.categories_title()}>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <FolderOpen size={16} aria-hidden="true" />
                {m.categories_title()}
              </h2>
              <CollapsibleChips>
                {availableCategories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className="flare-chip min-h-11 aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                    aria-pressed={selectedCategory === category.name}
                    onClick={() => onCategoryClick?.(category.name)}
                  >
                    {category.name}
                    <span className="text-xs tabular-nums opacity-70">
                      {category.postCount}
                    </span>
                  </button>
                ))}
              </CollapsibleChips>
            </div>
          ) : null}
          {tags.length > 0 ? (
            <div role="group" aria-label={m.tags_title()}>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <Hash size={16} aria-hidden="true" />
                {m.tags_title()}
              </h2>
              <CollapsibleChips>
                {tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    className="flare-chip min-h-11 aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                    aria-pressed={selectedTag === tag.name}
                    onClick={() => onTagClick(tag.name)}
                  >
                    #{tag.name}
                  </button>
                ))}
              </CollapsibleChips>
            </div>
          ) : null}
          {hasFilters ? (
            <div role="group" aria-label={m.search_filter_current()}>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <h2 className="font-semibold">{m.search_filter_current()}</h2>
                {onClearFilters ? (
                  <button
                    type="button"
                    className="flare-chip min-h-11"
                    onClick={onClearFilters}
                  >
                    {m.flare_posts_clear_filters()}
                  </button>
                ) : null}
              </div>
              <CollapsibleChips>
                {selectedCategory ? (
                  <button
                    type="button"
                    className="flare-chip min-h-11"
                    onClick={() => onCategoryClick?.(undefined)}
                    aria-label={m.search_filter_clear_category({
                      name: selectedCategory,
                    })}
                  >
                    {selectedCategory}
                    <X size={14} aria-hidden="true" />
                  </button>
                ) : null}
                {selectedTag ? (
                  <button
                    type="button"
                    className="flare-chip min-h-11"
                    onClick={() => onTagClick(undefined)}
                    aria-label={m.search_filter_clear_tag({
                      name: selectedTag,
                    })}
                  >
                    #{selectedTag}
                    <X size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </CollapsibleChips>
            </div>
          ) : null}
        </section>
      ) : null}
      <section className="flare-surface p-4 sm:p-6 md:p-8">
        {posts.length === 0 ? (
          <p className="py-16 text-center text-muted-foreground">
            {m.posts_no_posts()}
          </p>
        ) : (
          <div className="space-y-8">
            {years.map(([year, entries]) => (
              <section key={year} aria-label={year}>
                <h2 className="mb-4 flex items-center gap-3 text-2xl font-bold tabular-nums">
                  {year}
                  <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    {entries.length}
                  </span>
                </h2>
                <ol className="flare-archive-grid">
                  {entries.map((post) => (
                    <li key={post.id} className="min-w-0">
                      <Link
                        to="/post/$slug"
                        params={{ slug: post.slug }}
                        className="group flex h-full min-h-28 items-center gap-3 rounded-xl border border-border/60 bg-(--flare-surface-soft) p-3 transition-colors hover:border-primary/40 hover:bg-primary/5 sm:gap-4 sm:p-4"
                      >
                        <PostCover
                          src={post.coverImage}
                          title={post.title}
                          className="flare-archive-lead"
                        />
                        <div className="min-w-0 flex-1">
                          <h3 className="line-clamp-2 break-words text-base font-semibold leading-7 transition-colors group-hover:text-primary">
                            {post.title}
                          </h3>
                          <PostDate
                            date={post.publishedAt}
                            className="mt-2 block text-sm tabular-nums text-muted-foreground"
                          />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
        {isFetchNextPageError ? (
          <div className="flare-recovery mt-6" role="alert">
            <p>{m.flare_posts_next_page_failed()}</p>
            <button
              type="button"
              onClick={fetchNextPage}
              disabled={isFetchingNextPage}
              className="flare-chip min-h-11 disabled:opacity-50"
            >
              <RotateCw size={15} aria-hidden="true" />
              {isFetchingNextPage ? m.error_retrying() : m.error_retry()}
            </button>
          </div>
        ) : null}
        <div
          className="flex justify-center pt-6"
          role="status"
          aria-live="polite"
        >
          {hasNextPage && !isFetchNextPageError ? (
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={fetchNextPage}
              className="flare-chip min-h-11 px-5 disabled:opacity-50"
            >
              <ArrowDown size={16} />
              {isFetchingNextPage ? m.posts_loading() : m.tags_expand()}
            </button>
          ) : !isFetchNextPageError && posts.length > 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              {m.posts_end()}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

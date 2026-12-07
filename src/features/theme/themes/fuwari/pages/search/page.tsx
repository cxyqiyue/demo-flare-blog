import { ArrowLeft, Keyboard, Loader2, Search } from "lucide-react";
import { useEffect, useRef } from "react";
import type { SearchPageProps } from "@/features/theme/contract/pages";
import { useCompositionInput } from "@/hooks/use-composition-input";
import { m } from "@/paraglide/messages";

export function SearchPage({
  query,
  results,
  isSearching: isQuerySearching,
  isError: isQueryError,
  onRetry,
  onQueryChange,
  onQueryCompositionStart,
  onSelectPost,
  onBack,
}: SearchPageProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const input = useCompositionInput(
    query,
    onQueryChange,
    onQueryCompositionStart,
  );
  const hasQuery = input.value.trim() !== "";
  const isSearching = isQuerySearching || input.isInputAhead;
  const isError = !input.isInputAhead && isQueryError;
  const visibleResults =
    hasQuery && !input.isInputAhead && !isError ? results : [];

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 150);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col gap-6 pb-12">
      <div
        className="fuwari-card-base p-6 md:p-8 flex items-center gap-4 fuwari-onload-animation"
        style={{ animationDelay: "100ms" }}
      >
        <button
          type="button"
          onClick={onBack}
          className="group flex items-center justify-center w-10 h-10 rounded-xl bg-(--fuwari-btn-regular-bg) text-(--fuwari-btn-content) hover:bg-(--fuwari-btn-regular-bg-hover) transition-colors shrink-0"
          title={m.search_back()}
        >
          <ArrowLeft
            size={18}
            className="group-hover:-translate-x-0.5 transition-transform"
          />
        </button>
        <div className="relative flex-1 flex items-center">
          <Search className="absolute left-4 w-5 h-5 fuwari-text-30 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            aria-label={m.search_input_label()}
            aria-controls="fuwari-search-results"
            value={input.value}
            onChange={(e) =>
              input.onChange(e.currentTarget.value, e.nativeEvent as InputEvent)
            }
            onCompositionStart={input.onCompositionStart}
            onCompositionEnd={(e) => {
              e.currentTarget.value = input.onCompositionEnd(
                e.currentTarget.value,
              );
            }}
            placeholder={m.search_placeholder()}
            className="w-full pl-12 pr-12 py-3 rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-input-bg) focus:outline-none focus:border-(--fuwari-primary)/50 focus:bg-(--fuwari-primary)/5 transition-all fuwari-text-90 text-lg md:text-xl placeholder:text-black/30 dark:placeholder:text-white/30"
          />
          {isSearching && (
            <div className="absolute right-4 w-5 h-5 fuwari-text-50 pointer-events-none flex items-center justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          )}
        </div>
      </div>

      <div
        id="fuwari-search-results"
        className="flex flex-col gap-4"
        aria-busy={hasQuery && isSearching}
      >
        {hasQuery && isSearching && (
          <p role="status" className="py-8 text-center text-sm fuwari-text-50">
            {m.posts_loading()}
          </p>
        )}
        {!hasQuery && (
          <div
            className="fuwari-card-base p-16 flex flex-col items-center justify-center text-center fuwari-onload-animation"
            style={{ animationDelay: "200ms" }}
          >
            <div className="w-20 h-20 rounded-full bg-(--fuwari-btn-regular-bg) flex items-center justify-center mb-6 text-(--fuwari-btn-content)">
              <Keyboard size={32} strokeWidth={1.5} />
            </div>
            <h3 className="text-xl font-bold fuwari-text-75 mb-3">
              {m.search_fuwari_intro_title()}
            </h3>
            <p className="text-sm fuwari-text-50 max-w-sm">
              {m.search_fuwari_intro_desc()}
            </p>
          </div>
        )}

        {hasQuery && !isSearching && isError && (
          <div
            role="alert"
            className="fuwari-card-base p-12 flex items-center justify-center gap-4 text-center fuwari-onload-animation"
            style={{ animationDelay: "200ms" }}
          >
            <p className="text-lg fuwari-text-75">{m.search_failed()}</p>
            <button
              type="button"
              onClick={onRetry}
              className="text-sm font-semibold fuwari-text-90 underline underline-offset-4"
            >
              {m.error_retry()}
            </button>
          </div>
        )}

        {hasQuery &&
          !isSearching &&
          !isError &&
          visibleResults.length === 0 && (
            <div
              role="status"
              className="fuwari-card-base p-12 flex flex-col items-center justify-center text-center fuwari-onload-animation"
              style={{ animationDelay: "200ms" }}
            >
              <div className="w-16 h-16 rounded-full bg-(--fuwari-btn-regular-bg) flex items-center justify-center mb-4 text-(--fuwari-btn-content)">
                <Search size={24} strokeWidth={1.5} />
              </div>
              <h3 className="text-lg font-bold fuwari-text-75 mb-2">
                {m.search_no_results()}
              </h3>
              <p className="text-sm fuwari-text-50">
                {m.search_no_results_with_query({ query })}
              </p>
            </div>
          )}

        {visibleResults.map((result, index) => (
          <button
            type="button"
            key={result.post.id}
            onClick={() => onSelectPost(result.post.slug)}
            className="fuwari-card-base p-6 text-left w-full group hover:-translate-y-1 hover:shadow-lg transition-all duration-300 flex flex-col gap-3 fuwari-onload-animation outline-none focus-visible:ring-2 focus-visible:ring-(--fuwari-primary)/50"
            style={{ animationDelay: `${200 + index * 50}ms` }}
          >
            <h2
              className="text-xl font-bold fuwari-text-90 group-hover:text-(--fuwari-primary) transition-colors"
              style={{ viewTransitionName: `post-title-${result.post.slug}` }}
              dangerouslySetInnerHTML={{
                __html: result.matches.title || result.post.title,
              }}
            />
            <p
              className="text-sm fuwari-text-75 line-clamp-3 leading-relaxed"
              dangerouslySetInnerHTML={{
                __html:
                  result.matches.summary ||
                  result.post.summary ||
                  result.matches.contentSnippet ||
                  "",
              }}
            />
            {result.post.tags.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2 mt-auto">
                {result.post.tags.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs font-mono text-(--fuwari-btn-content) bg-(--fuwari-btn-regular-bg) px-2 py-1 rounded-md"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
            <style
              dangerouslySetInnerHTML={{
                __html: `.fuwari-card-base mark { background-color: transparent; color: var(--fuwari-primary); font-weight: 600; padding: 0 0.1em; }`,
              }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

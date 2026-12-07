import { ArrowLeft } from "lucide-react";
import { useEffect, useId, useRef } from "react";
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
  const inputId = useId();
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
    const timer = setTimeout(() => inputRef.current?.focus(), 100);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="w-full max-w-3xl mx-auto px-6 md:px-0 py-12 md:py-20">
      <header className="flex items-center justify-between mb-12">
        <button
          type="button"
          onClick={onBack}
          className="group flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft
            size={18}
            className="group-hover:-translate-x-1 transition-transform"
          />
          <span className="font-mono text-xs uppercase tracking-widest">
            {m.search_back()}
          </span>
        </button>
      </header>

      <section className="mb-16">
        <div className="relative flex items-center gap-4 border-b border-border/30 pb-4 focus-within:border-foreground transition-all">
          <div className="flex-1">
            <label
              htmlFor={inputId}
              className="block text-[10px] font-mono text-muted-foreground uppercase tracking-widest mb-1 opacity-50"
            >
              {m.search_input_label()}
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="search"
              aria-controls={`${inputId}-results`}
              value={input.value}
              onChange={(e) =>
                input.onChange(
                  e.currentTarget.value,
                  e.nativeEvent as InputEvent,
                )
              }
              onCompositionStart={input.onCompositionStart}
              onCompositionEnd={(e) => {
                e.currentTarget.value = input.onCompositionEnd(
                  e.currentTarget.value,
                );
              }}
              placeholder="..."
              className="w-full bg-transparent text-4xl md:text-5xl font-serif text-foreground placeholder:text-muted-foreground/10 focus:outline-none rounded-none selection:bg-foreground selection:text-background"
            />
          </div>
        </div>
      </section>

      <section
        id={`${inputId}-results`}
        className="space-y-4"
        aria-busy={hasQuery && isSearching}
      >
        {hasQuery && isSearching && (
          <p role="status" className="py-8 text-sm text-muted-foreground">
            {m.posts_loading()}
          </p>
        )}
        {hasQuery && !isSearching && isError && (
          <div
            role="alert"
            className="py-12 flex items-center justify-between gap-4"
          >
            <p className="font-serif text-lg text-muted-foreground">
              {m.search_failed()}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="font-mono text-xs uppercase tracking-widest underline underline-offset-4"
            >
              {m.error_retry()}
            </button>
          </div>
        )}

        {hasQuery &&
          !isSearching &&
          !isError &&
          visibleResults.length === 0 && (
            <div role="status" className="py-12 opacity-50">
              <p className="font-serif text-lg text-muted-foreground">
                {m.search_no_results()} "{query}"
              </p>
            </div>
          )}

        {visibleResults.map((result) => (
          <button
            type="button"
            key={result.post.id}
            onClick={() => onSelectPost(result.post.slug)}
            className="group relative w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer p-4 -mx-4 transition-all duration-300 rounded-lg hover:bg-muted/10"
          >
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <h4
                  className="text-lg md:text-xl text-muted-foreground font-serif tracking-tight transition-colors duration-300 group-hover:text-foreground"
                  style={{
                    viewTransitionName: `post-title-${result.post.slug}`,
                  }}
                  dangerouslySetInnerHTML={{
                    __html: result.matches.title || result.post.title,
                  }}
                />
              </div>
              <p
                className="text-sm font-sans text-muted-foreground line-clamp-2 opacity-60 group-hover:opacity-100 transition-opacity duration-300"
                dangerouslySetInnerHTML={{
                  __html: result.matches.summary || result.post.summary || "",
                }}
              />
              {result.post.tags.length > 0 && (
                <div className="flex gap-2 pt-2">
                  {result.post.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-[9px] uppercase tracking-wider font-mono text-muted-foreground/60 border border-border/30 px-1.5 py-0.5 rounded-sm"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </button>
        ))}
      </section>
    </div>
  );
}

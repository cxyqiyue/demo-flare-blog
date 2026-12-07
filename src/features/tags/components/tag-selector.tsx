import {
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Check, Hash, Loader2, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  isSessionTransitionPending,
  sessionQueryIdentity,
} from "@/features/auth/session-query-cache";
import { createTagFn } from "@/features/tags/api/tags.api";
import { TAGS_KEYS, tagsAdminQueryOptions } from "@/features/tags/queries";
import { authClient } from "@/lib/auth/auth.client";
import type { Tag } from "@/lib/db/schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

interface TagSelectorProps {
  value: Array<number>;
  onChange: (value: Array<number>) => void;
  /** A different editor target must never consume an earlier create receipt. */
  editorSessionKey: string | number;
  disabled?: boolean;
}

interface CreateTagRequest {
  name: string;
  session: object;
  queryKey: QueryKey;
  query: object | undefined;
}

export function TagSelector({
  value = [],
  onChange,
  editorSessionKey,
  disabled,
}: TagSelectorProps) {
  const [open, setOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const { data: authSession, isPending: isSessionPending } =
    authClient.useSession();
  const viewer = isSessionPending
    ? null
    : sessionQueryIdentity(authSession?.user);
  // Keep metadata from one viewer out of a newly mounted viewer's observer.
  // The session id also fences signing back in as the same account.
  const viewerSession = viewer
    ? JSON.stringify([viewer, authSession?.session?.id ?? null])
    : null;
  const adminQuery = tagsAdminQueryOptions({}, viewerSession);
  const { queryKey } = adminQuery;
  const {
    data: queriedTags = [],
    isLoading: isTagsLoading,
    isError,
  } = useQuery({
    ...adminQuery,
    queryKey,
    enabled: viewerSession !== null,
  });
  const tags = viewerSession === null ? [] : queriedTags;
  const [isCreating, setIsCreating] = useState(false);
  const editorSessionRef = useRef<object | null>(null);
  const createLockRef = useRef<CreateTagRequest | null>(null);
  const latestRef = useRef({ value, onChange, disabled });

  useLayoutEffect(() => {
    latestRef.current = { value, onChange, disabled };
  });

  useLayoutEffect(() => {
    const session = {};
    editorSessionRef.current = session;
    createLockRef.current = null;
    setIsCreating(false);
    setSearchTerm("");
    setOpen(false);
    return () => {
      editorSessionRef.current = null;
      createLockRef.current = null;
    };
  }, [editorSessionKey, viewerSession, disabled]);

  const isCurrentRequest = (request: CreateTagRequest) =>
    editorSessionRef.current === request.session &&
    createLockRef.current === request &&
    !latestRef.current.disabled &&
    !isSessionTransitionPending(queryClient) &&
    // A logout can clear queries before the auth atom changes. Do not recreate
    // the removed cache entry from a late mutation callback in that interval.
    queryClient.getQueryCache().find({
      queryKey: request.queryKey,
      exact: true,
    }) === request.query;

  const updateSelection = (next: Array<number>) => {
    latestRef.current.value = next;
    latestRef.current.onChange(next);
  };

  const createTagMutation = useMutation({
    mutationFn: (request: CreateTagRequest) =>
      createTagFn({ data: { name: request.name } }),
    retry: false,
    onSuccess: (result, request) => {
      if (!isCurrentRequest(request)) return;
      if (result.error) {
        toast.error(m.tag_selector_create_fail(), {
          description: m.tag_selector_create_fail_desc(),
        });
        return;
      }

      const newTag = result.data;
      queryClient.setQueryData(
        request.queryKey,
        (current: Array<Tag> | undefined) =>
          [
            ...(current ?? []).filter((tag) => tag.id !== newTag.id),
            newTag,
          ].sort((a, b) => a.name.localeCompare(b.name)),
      );
      const selection = latestRef.current.value;
      if (!selection.includes(newTag.id)) {
        updateSelection([...selection, newTag.id]);
      }
      void queryClient.invalidateQueries({
        queryKey: TAGS_KEYS.admin,
        refetchType: "none",
      });
    },
    onError: (_error, request) => {
      if (!isCurrentRequest(request)) return;
      toast.error(m.tag_selector_create_fail(), {
        description: m.tag_selector_create_fail_desc(),
      });
    },
    onSettled: (_result, _error, request) => {
      if (createLockRef.current !== request) return;
      createLockRef.current = null;
      if (editorSessionRef.current === request.session) setIsCreating(false);
    },
  });

  const createTag = () => {
    const name = searchTerm.trim();
    const session = editorSessionRef.current;
    if (
      !name ||
      !session ||
      !viewerSession ||
      disabled ||
      isTagsLoading ||
      isError ||
      createLockRef.current ||
      isSessionTransitionPending(queryClient)
    )
      return;
    const request: CreateTagRequest = {
      name,
      session,
      queryKey,
      query: queryClient.getQueryCache().find({ queryKey, exact: true }),
    };
    if (!request.query) return;
    createLockRef.current = request;
    setIsCreating(true);
    setSearchTerm("");
    createTagMutation.mutate(request);
  };

  const selectedTags = useMemo(
    () => tags.filter((tag) => value.includes(tag.id)),
    [tags, value],
  );

  const availableTags = useMemo(
    () =>
      tags.filter((tag) =>
        tag.name.toLowerCase().includes(searchTerm.toLowerCase()),
      ),
    [tags, searchTerm],
  );

  const toggleTag = (tagId: number) => {
    if (disabled || !viewerSession) return;
    const selection = latestRef.current.value;
    updateSelection(
      selection.includes(tagId)
        ? selection.filter((id) => id !== tagId)
        : [...selection, tagId],
    );
    setSearchTerm("");
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled || !viewerSession || e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const trimmedTerm = searchTerm.trim();
      if (!trimmedTerm) return;

      const exactMatch = tags.find(
        (t) => t.name.toLowerCase() === trimmedTerm.toLowerCase(),
      );

      if (exactMatch) {
        if (!value.includes(exactMatch.id)) {
          toggleTag(exactMatch.id);
        } else {
          setSearchTerm("");
        }
      } else {
        createTag();
      }
    } else if (
      e.key === "Backspace" &&
      searchTerm === "" &&
      selectedTags.length > 0
    ) {
      const lastTag = selectedTags[selectedTags.length - 1];
      updateSelection(
        latestRef.current.value.filter((id) => id !== lastTag.id),
      );
    }
  };

  // Click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Only show loading if we are fetching tags for the FIRST time and have no data
  const isInitialLoading = isTagsLoading && tags.length === 0;

  if (isFlare)
    return (
      <div
        ref={containerRef}
        className="space-y-3 rounded-xl border border-border bg-card p-3"
      >
        <input
          ref={inputRef}
          type="search"
          aria-label={m.tag_selector_search_placeholder()}
          value={searchTerm}
          disabled={disabled || !viewerSession || isInitialLoading}
          onChange={(event) => setSearchTerm(event.target.value)}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing) handleKeyDown(event);
          }}
          placeholder={m.tag_selector_search_placeholder()}
          className="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-primary sm:text-sm"
        />
        {selectedTags.length ? (
          <div
            className="flex flex-wrap gap-2"
            aria-label={m.editor_meta_tags()}
          >
            {selectedTags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex max-w-full items-center rounded-full border border-primary/30 bg-primary/10 pl-3 text-sm text-primary"
              >
                <span className="min-w-0 break-words">#{tag.name}</span>
                <button
                  type="button"
                  disabled={disabled || !viewerSession}
                  onClick={() => toggleTag(tag.id)}
                  aria-label={m.tag_remove({ name: tag.name })}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                >
                  <X size={16} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {isInitialLoading ? (
          <p
            role="status"
            className="flex items-center gap-2 text-sm text-muted-foreground"
          >
            <Loader2 size={16} className="animate-spin" />
            {m.posts_loading()}
          </p>
        ) : isError ? (
          <p role="alert" className="text-sm text-destructive">
            {m.tag_selector_load_fail()}
          </p>
        ) : (
          <div className="flex max-h-52 flex-wrap gap-2 overflow-y-auto overscroll-contain">
            {availableTags.map((tag) => (
              <button
                type="button"
                key={tag.id}
                disabled={disabled || !viewerSession}
                aria-pressed={value.includes(tag.id)}
                onClick={() => toggleTag(tag.id)}
                className={`flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${value.includes(tag.id) ? "border-primary/40 bg-primary/10 text-primary" : "border-border hover:bg-muted"}`}
              >
                <span className="break-words">{tag.name}</span>
                {value.includes(tag.id) ? (
                  <Check size={14} className="shrink-0" />
                ) : null}
              </button>
            ))}
            {!availableTags.length && !searchTerm ? (
              <p className="text-sm text-muted-foreground">
                {m.tag_selector_empty()}
              </p>
            ) : null}
          </div>
        )}
        {searchTerm.trim() &&
        !tags.some(
          (tag) => tag.name.toLowerCase() === searchTerm.trim().toLowerCase(),
        ) ? (
          <button
            type="button"
            disabled={disabled || !viewerSession || isCreating || isError}
            onClick={createTag}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary hover:bg-primary/10"
          >
            {isCreating ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Plus size={16} />
            )}
            {m.tag_selector_create_action({ searchTerm: searchTerm.trim() })}
          </button>
        ) : null}
      </div>
    );

  return (
    <div className="relative group" ref={containerRef}>
      {/* Main Container */}
      <div
        onClick={() => {
          if (!disabled && !isInitialLoading) {
            inputRef.current?.focus();
            setOpen(true);
          }
        }}
        className={cn(
          isFuwari
            ? "min-h-9 w-full rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-input-bg) px-2 py-1.5 text-sm transition-colors cursor-text flex flex-wrap items-center gap-1.5 focus-within:border-(--fuwari-primary)/50"
            : "min-h-9 w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-sm shadow-sm transition-colors cursor-text",
          "focus-within:ring-1 focus-within:ring-ring focus-within:border-ring",
          (disabled || isInitialLoading) && "cursor-not-allowed opacity-50",
          "flex flex-wrap items-center gap-1.5",
        )}
      >
        {/* Selected Tags */}
        {selectedTags.map((tag) => (
          <Badge
            key={tag.id}
            variant="secondary"
            className="h-5 px-1.5 gap-1 text-[10px] items-center bg-secondary hover:bg-secondary/80 transition-colors"
          >
            <Hash size={10} className="text-muted-foreground/50" />
            <span className="truncate max-w-37.5">{tag.name}</span>
            <div
              role="button"
              className="ml-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 p-0.5 cursor-pointer"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!disabled) toggleTag(tag.id);
              }}
            >
              <X size={10} />
            </div>
          </Badge>
        ))}

        {/* Input */}
        <input
          ref={inputRef}
          type="text"
          aria-label={m.tag_selector_search_placeholder()}
          className="flex-1 min-w-20 bg-transparent outline-none placeholder:text-muted-foreground text-sm h-6"
          placeholder={
            selectedTags.length === 0 ? m.tag_selector_search_placeholder() : ""
          }
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => !isInitialLoading && setOpen(true)}
          disabled={disabled || !viewerSession || isInitialLoading}
        />

        {/* Loading Spinner */}
        {(isInitialLoading || isCreating) && (
          <div className="animate-spin text-muted-foreground mr-1">
            <Loader2 size={12} />
          </div>
        )}
      </div>

      {/* Dropdown Menu */}
      {open && !disabled && (
        <div
          className={
            isFuwari
              ? "fuwari-card-base absolute top-full left-0 z-50 mt-1 w-full p-1.5 shadow-lg animate-in fade-in-0 zoom-in-95"
              : "absolute top-full left-0 z-50 mt-1 w-full rounded-md border bg-popover text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2"
          }
        >
          <div className="max-h-50 w-full overflow-y-auto overflow-x-hidden p-1">
            {/* Create Option */}
            {searchTerm &&
              !tags.some(
                (t) => t.name.toLowerCase() === searchTerm.toLowerCase(),
              ) && (
                <button
                  type="button"
                  disabled={isCreating || isError || !viewerSession}
                  className={
                    isFuwari
                      ? "relative flex w-full cursor-pointer select-none items-center rounded-lg px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-(--fuwari-btn-plain-bg-hover) hover:text-(--fuwari-primary) fuwari-text-75"
                      : "relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground"
                  }
                  onClick={createTag}
                >
                  <Plus className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span>{m.tag_selector_create_action({ searchTerm })}</span>
                </button>
              )}

            {/* Filtered List */}
            {isError ? (
              <div className="p-2 text-xs text-destructive text-center">
                <p>{m.tag_selector_load_fail()}</p>
              </div>
            ) : availableTags.length === 0 && !searchTerm ? (
              <p
                className={
                  isFuwari
                    ? "p-2 text-sm fuwari-text-50 text-center"
                    : "p-2 text-xs text-muted-foreground text-center"
                }
              >
                {searchTerm
                  ? m.tag_selector_no_match()
                  : m.tag_selector_empty()}
              </p>
            ) : availableTags.length === 0 &&
              searchTerm &&
              !isCreating ? null : (
              availableTags.map((tag) => {
                const isSelected = value.includes(tag.id);
                return (
                  <div
                    key={tag.id}
                    className={cn(
                      isFuwari
                        ? "relative flex cursor-pointer select-none items-center rounded-lg px-2 py-1.5 text-sm outline-none transition-colors"
                        : "relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors",
                      isSelected
                        ? isFuwari
                          ? "bg-(--fuwari-primary)/10 text-(--fuwari-primary) font-semibold"
                          : "bg-accent/50 text-accent-foreground"
                        : isFuwari
                          ? "fuwari-text-75 hover:bg-(--fuwari-btn-plain-bg-hover) hover:text-(--fuwari-primary)"
                          : "hover:bg-accent hover:text-accent-foreground",
                    )}
                    onClick={() => toggleTag(tag.id)}
                  >
                    <Hash className="mr-2 h-4 w-4 text-muted-foreground/50" />
                    <span className="flex-1 truncate">{tag.name}</span>
                    {isSelected && (
                      <Check className="ml-auto h-4 w-4 opacity-50" />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ListFilter, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { AdminPagination } from "@/components/admin/admin-pagination";
import { ErrorPage } from "@/components/common/error-page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { createEmptyPostFn } from "@/features/posts/api/posts.admin.api";
import { POSTS_KEYS } from "@/features/posts/queries";
import {
  FlareAdminHeader,
  FlareAdminPanel,
  FlareAdminState,
} from "@/features/theme/themes/flare/components/admin/page";
import { useDebounce } from "@/hooks/use-debounce";
import { ADMIN_ITEMS_PER_PAGE } from "@/lib/constants";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import { BatchActionBar, PostRow, PostsToolbar } from "./components";
import { useBatchUpdatePostsStatus, useDeletePost, usePosts } from "./hooks";
import { PostManagerSkeleton } from "./post-manager-skeleton";
import type {
  PostListItem,
  SortDirection,
  SortField,
  StatusFilter,
} from "./types";

// Re-export types for external use
export {
  SORT_DIRECTIONS,
  SORT_FIELDS,
  type SortDirection,
  type SortField,
  STATUS_FILTERS,
  type StatusFilter,
} from "./types";

interface PostManagerProps {
  page: number;
  status: StatusFilter;
  sortDir: SortDirection;
  sortBy: SortField;
  search: string;
  onPageChange: (page: number) => void;
  onStatusChange: (status: StatusFilter) => void;
  onSortUpdate: (update: { dir?: SortDirection; sortBy?: SortField }) => void;
  onSearchChange: (search: string) => void;
  onResetFilters: () => void;
}

export function PostManager({
  page,
  status,
  sortDir,
  sortBy,
  search,
  onPageChange,
  onStatusChange,
  onSortUpdate,
  onSearchChange,
  onResetFilters,
}: PostManagerProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [postToDelete, setPostToDelete] = useState<PostListItem | null>(null);

  // Batch selection state
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [batchTarget, setBatchTarget] = useState<"published" | "draft" | null>(
    null,
  );

  // Local search input state for debouncing
  const [searchInput, setSearchInput] = useState(search);
  const debouncedSearch = useDebounce(searchInput, 300);

  // Clear selection whenever list filters change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [page, status, sortDir, sortBy, debouncedSearch]);

  // Sync URL when debounced search changes
  useEffect(() => {
    if (debouncedSearch !== search) {
      onSearchChange(debouncedSearch);
    }
  }, [debouncedSearch, search, onSearchChange]);

  // Sync local state when URL search changes (e.g., browser back/forward, reset)
  useEffect(() => {
    if (search !== searchInput && search !== debouncedSearch) {
      setSearchInput(search);
    }
  }, [search]);

  // Fetch posts data using debounced search
  const { posts, totalCount, totalPages, isPending, error } = usePosts({
    page,
    status,
    sortDir,
    sortBy,
    search: debouncedSearch,
  });

  // Create empty post mutation
  const createMutation = useMutation({
    mutationFn: () => createEmptyPostFn(),
    onSuccess: (createdPost) => {
      // Precise invalidation for new post creation
      queryClient.invalidateQueries({ queryKey: POSTS_KEYS.adminLists });
      queryClient.invalidateQueries({ queryKey: POSTS_KEYS.counts });
      navigate({
        to: "/admin/posts/edit/$id",
        params: { id: String(createdPost.id) },
      });
    },
  });

  // Delete mutation
  const deleteMutation = useDeletePost({
    onSuccess: () => setPostToDelete(null),
  });

  // Batch status mutation
  const batchMutation = useBatchUpdatePostsStatus({
    onSuccess: () => setSelectedIds(new Set()),
  });

  const handleDelete = (post: PostListItem) => {
    setPostToDelete(post);
  };

  const confirmDelete = () => {
    if (postToDelete) {
      deleteMutation.mutate(postToDelete);
    }
  };

  // --- Batch selection handlers ---
  const toggleSelected = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const pageIds = posts.map((post) => post.id);
  const allSelected =
    posts.length > 0 && posts.every((post) => selectedIds.has(post.id));

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        for (const id of pageIds) next.add(id);
      } else {
        for (const id of pageIds) next.delete(id);
      }
      return next;
    });
  };

  const confirmBatch = () => {
    if (!batchTarget || selectedIds.size === 0) return;
    batchMutation.mutate({
      ids: [...selectedIds],
      status: batchTarget,
    });
    setBatchTarget(null);
  };

  if (isFlare) {
    return (
      <div className="flare-admin-page">
        <FlareAdminHeader
          title={m.admin_posts_title()}
          count={m.admin_items_count({ count: totalCount })}
          actions={
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
            >
              <Plus size={16} />
              {createMutation.isPending
                ? m.admin_posts_creating()
                : m.admin_posts_create()}
            </Button>
          }
        />
        <PostsToolbar
          searchTerm={searchInput}
          onSearchChange={setSearchInput}
          status={status}
          onStatusChange={onStatusChange}
          sortDir={sortDir}
          sortBy={sortBy}
          onSortUpdate={onSortUpdate}
          onResetFilters={() => {
            setSearchInput("");
            onResetFilters();
          }}
        />
        <FlareAdminPanel>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={allSelected}
                onCheckedChange={toggleSelectAll}
              />
              {m.admin_posts_select_all()}
            </label>
            <span className="text-sm tabular-nums text-muted-foreground">
              {totalCount}
            </span>
          </div>
          {selectedIds.size ? (
            <div className="flare-admin-batch-bar mb-4">
              <span className="mr-auto text-sm tabular-nums">
                {m.comments_batch_selected({ count: selectedIds.size })}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setBatchTarget("published")}
                disabled={batchMutation.isPending}
              >
                {m.admin_posts_filter_published()}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setBatchTarget("draft")}
                disabled={batchMutation.isPending}
              >
                {m.admin_posts_filter_draft()}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={batchMutation.isPending}
                onClick={() => setSelectedIds(new Set())}
              >
                {m.comments_batch_cancel()}
              </Button>
            </div>
          ) : null}
          {error ? (
            <FlareAdminState
              error
              title={m.error_title()}
              description={m.error_desc()}
              action={
                <Button
                  variant="outline"
                  onClick={() =>
                    void queryClient.refetchQueries({
                      queryKey: POSTS_KEYS.adminLists,
                    })
                  }
                >
                  {m.error_retry()}
                </Button>
              }
            />
          ) : null}
          {isPending ? (
            <div className="space-y-3" aria-busy="true">
              {Array.from({ length: 3 }, (_, i) => (
                <div
                  key={i}
                  className="h-32 animate-pulse rounded-xl bg-muted/50"
                />
              ))}
            </div>
          ) : posts.length ? (
            <div className="flare-admin-list">
              {posts.map((post) => (
                <PostRow
                  key={post.id}
                  post={post}
                  selected={selectedIds.has(post.id)}
                  onSelectChange={(checked) => toggleSelected(post.id, checked)}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          ) : !error ? (
            <FlareAdminState
              title={m.admin_posts_no_match()}
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearchInput("");
                    onResetFilters();
                  }}
                >
                  {m.admin_posts_clear_filters()}
                </Button>
              }
            />
          ) : null}
        </FlareAdminPanel>
        <AdminPagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={totalCount}
          itemsPerPage={ADMIN_ITEMS_PER_PAGE}
          currentPageItemCount={posts.length}
          onPageChange={onPageChange}
        />
        <ConfirmationModal
          isOpen={Boolean(postToDelete)}
          onClose={() => setPostToDelete(null)}
          onConfirm={confirmDelete}
          title={m.admin_posts_delete_confirm_title()}
          message={m.admin_posts_delete_confirm_desc({
            title: postToDelete?.title ?? "",
          })}
          confirmLabel={m.admin_posts_delete_confirm_btn()}
          isDanger
          isLoading={deleteMutation.isPending}
        />
        <ConfirmationModal
          isOpen={batchTarget !== null}
          onClose={() => !batchMutation.isPending && setBatchTarget(null)}
          onConfirm={confirmBatch}
          title={
            batchTarget === "published"
              ? m.admin_posts_batch_publish_confirm_title()
              : m.admin_posts_batch_draft_confirm_title()
          }
          message={
            batchTarget === "published"
              ? m.admin_posts_batch_publish_confirm_desc({
                  count: String(selectedIds.size),
                })
              : m.admin_posts_batch_draft_confirm_desc({
                  count: String(selectedIds.size),
                })
          }
          confirmLabel={m.admin_posts_batch_confirm_btn()}
          isLoading={batchMutation.isPending}
        />
      </div>
    );
  }

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div
          className="fuwari-card-base p-4 sm:p-5 md:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 fuwari-onload-animation"
          style={{ animationDelay: "100ms" }}
        >
          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-bold fuwari-text-90">
              {m.admin_posts_title()}
            </h1>
            <p className="text-sm fuwari-text-50 mt-0.5">
              {m.admin_posts_sys_name()}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
              className="h-10 px-5 gap-2"
            >
              <Plus size={16} strokeWidth={1.5} />
              {createMutation.isPending
                ? m.admin_posts_creating()
                : m.admin_posts_create()}
            </Button>
          </div>
        </div>

        {/* Toolbar */}
        <div
          className="fuwari-onload-animation"
          style={{ animationDelay: "150ms" }}
        >
          <PostsToolbar
            searchTerm={searchInput}
            onSearchChange={setSearchInput}
            status={status}
            onStatusChange={onStatusChange}
            sortDir={sortDir}
            sortBy={sortBy}
            onSortUpdate={onSortUpdate}
            onResetFilters={() => {
              setSearchInput("");
              onResetFilters();
            }}
          />
        </div>

        {/* List Content */}
        <div
          className="flex flex-col gap-4 fuwari-onload-animation"
          style={{ animationDelay: "200ms" }}
        >
          {error ? (
            <ErrorPage />
          ) : isPending ? (
            <PostManagerSkeleton />
          ) : (
            <>
              {posts.length === 0 ? (
                <div className="fuwari-card-base p-16 flex flex-col items-center justify-center gap-3 fuwari-text-50">
                  <ListFilter
                    size={32}
                    strokeWidth={1.5}
                    className="opacity-30"
                  />
                  <p className="text-sm sm:text-base font-medium">
                    {m.admin_posts_no_match()}
                  </p>
                  <Button variant="ghost" onClick={onResetFilters}>
                    {m.admin_posts_clear_filters()}
                  </Button>
                </div>
              ) : (
                <>
                  <BatchActionBar
                    selectedCount={selectedIds.size}
                    isPending={batchMutation.isPending}
                    onPublish={() => setBatchTarget("published")}
                    onDraft={() => setBatchTarget("draft")}
                    onClear={() => setSelectedIds(new Set())}
                  />

                  <div className="fuwari-card-base">
                    {/* Desktop Header */}
                    <div className="hidden md:grid grid-cols-12 gap-4 px-5 py-3 text-xs sm:text-sm fuwari-text-50 border-b border-(--fuwari-input-border)">
                      <div className="col-span-1">
                        <Checkbox
                          checked={allSelected}
                          onCheckedChange={toggleSelectAll}
                          aria-label={m.admin_posts_select_all()}
                        />
                      </div>
                      <div className="col-span-5">
                        {m.admin_posts_col_info()}
                      </div>
                      <div className="col-span-3">
                        {m.admin_posts_col_status()}
                      </div>
                      <div className="col-span-2">
                        {m.admin_posts_col_time()}
                      </div>
                      <div className="col-span-1"></div>
                    </div>

                    <div>
                      {posts.map((post) => (
                        <PostRow
                          key={post.id}
                          post={post}
                          selected={selectedIds.has(post.id)}
                          onSelectChange={(checked) =>
                            toggleSelected(post.id, checked)
                          }
                          onDelete={handleDelete}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Pagination */}
        <div
          className="fuwari-onload-animation"
          style={{ animationDelay: "250ms" }}
        >
          <AdminPagination
            currentPage={page}
            totalPages={totalPages}
            totalItems={totalCount}
            itemsPerPage={ADMIN_ITEMS_PER_PAGE}
            currentPageItemCount={posts.length}
            onPageChange={onPageChange}
          />
        </div>

        {/* --- Confirmation Modal --- */}
        <ConfirmationModal
          isOpen={!!postToDelete}
          onClose={() => !deleteMutation.isPending && setPostToDelete(null)}
          onConfirm={confirmDelete}
          title={m.admin_posts_delete_confirm_title()}
          message={m.admin_posts_delete_confirm_desc({
            title: postToDelete?.title ?? "",
          })}
          confirmLabel={m.admin_posts_delete_confirm_btn()}
          isDanger={true}
          isLoading={deleteMutation.isPending}
        />

        {/* --- Batch Status Confirmation Modal --- */}
        <ConfirmationModal
          isOpen={batchTarget !== null}
          onClose={() => !batchMutation.isPending && setBatchTarget(null)}
          onConfirm={confirmBatch}
          title={
            batchTarget === "published"
              ? m.admin_posts_batch_publish_confirm_title()
              : m.admin_posts_batch_draft_confirm_title()
          }
          message={
            batchTarget === "published"
              ? m.admin_posts_batch_publish_confirm_desc({
                  count: String(selectedIds.size),
                })
              : m.admin_posts_batch_draft_confirm_desc({
                  count: String(selectedIds.size),
                })
          }
          confirmLabel={m.admin_posts_batch_confirm_btn()}
          isLoading={batchMutation.isPending}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-end gap-4 animate-in fade-in slide-in-from-bottom-4 duration-1000 fill-mode-both border-b border-border/30 pb-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-serif font-medium tracking-tight">
            {m.admin_posts_title()}
          </h1>
          <div className="flex items-center gap-2">
            <p className="text-xs font-mono text-muted-foreground uppercase tracking-widest">
              {m.admin_posts_sys_name()}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending}
            className="h-10 px-6 text-[11px] uppercase tracking-[0.2em] font-medium rounded-none gap-2 bg-foreground text-background hover:bg-foreground/90 disabled:opacity-50"
          >
            <Plus size={14} />
            {createMutation.isPending
              ? m.admin_posts_creating()
              : m.admin_posts_create()}
          </Button>
        </div>
      </div>

      <div className="animate-in fade-in duration-1000 delay-100 fill-mode-both space-y-8">
        {/* Toolbar */}
        <PostsToolbar
          searchTerm={searchInput}
          onSearchChange={setSearchInput}
          status={status}
          onStatusChange={onStatusChange}
          sortDir={sortDir}
          sortBy={sortBy}
          onSortUpdate={onSortUpdate}
          onResetFilters={() => {
            setSearchInput("");
            onResetFilters();
          }}
        />

        {/* List Content */}
        {error ? (
          <ErrorPage />
        ) : isPending ? (
          <PostManagerSkeleton />
        ) : (
          <div className="space-y-0">
            {posts.length === 0 ? (
              <div className="py-24 flex flex-col items-center justify-center text-muted-foreground gap-4 border border-dashed border-border/30">
                <ListFilter size={32} strokeWidth={1} className="opacity-20" />
                <div className="text-center font-mono text-xs">
                  {m.admin_posts_no_match()}
                  <button
                    className="mt-4 block mx-auto text-[10px] uppercase tracking-widest font-bold hover:underline"
                    onClick={onResetFilters}
                  >
                    [ {m.admin_posts_clear_filters()} ]
                  </button>
                </div>
              </div>
            ) : (
              <>
                <BatchActionBar
                  selectedCount={selectedIds.size}
                  isPending={batchMutation.isPending}
                  onPublish={() => setBatchTarget("published")}
                  onDraft={() => setBatchTarget("draft")}
                  onClear={() => setSelectedIds(new Set())}
                />

                {/* Desktop Header */}
                <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-2 text-[9px] uppercase tracking-[0.3em] text-muted-foreground font-mono border-b border-border/30 bg-muted/10">
                  <div className="col-span-1">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={toggleSelectAll}
                      aria-label={m.admin_posts_select_all()}
                    />
                  </div>
                  <div className="col-span-5">{m.admin_posts_col_info()}</div>
                  <div className="col-span-3">{m.admin_posts_col_status()}</div>
                  <div className="col-span-2">{m.admin_posts_col_time()}</div>
                  <div className="col-span-1"></div>
                </div>

                <div className="divide-y divide-border/30 border-b border-border/30">
                  {posts.map((post) => (
                    <PostRow
                      key={post.id}
                      post={post}
                      selected={selectedIds.has(post.id)}
                      onSelectChange={(checked) =>
                        toggleSelected(post.id, checked)
                      }
                      onDelete={handleDelete}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Pagination */}
        <AdminPagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={totalCount}
          itemsPerPage={ADMIN_ITEMS_PER_PAGE}
          currentPageItemCount={posts.length}
          onPageChange={onPageChange}
        />
      </div>

      {/* --- Confirmation Modal --- */}
      <ConfirmationModal
        isOpen={!!postToDelete}
        onClose={() => !deleteMutation.isPending && setPostToDelete(null)}
        onConfirm={confirmDelete}
        title={m.admin_posts_delete_confirm_title()}
        message={m.admin_posts_delete_confirm_desc({
          title: postToDelete?.title ?? "",
        })}
        confirmLabel={m.admin_posts_delete_confirm_btn()}
        isDanger={true}
        isLoading={deleteMutation.isPending}
      />

      {/* --- Batch Status Confirmation Modal --- */}
      <ConfirmationModal
        isOpen={batchTarget !== null}
        onClose={() => !batchMutation.isPending && setBatchTarget(null)}
        onConfirm={confirmBatch}
        title={
          batchTarget === "published"
            ? m.admin_posts_batch_publish_confirm_title()
            : m.admin_posts_batch_draft_confirm_title()
        }
        message={
          batchTarget === "published"
            ? m.admin_posts_batch_publish_confirm_desc({
                count: String(selectedIds.size),
              })
            : m.admin_posts_batch_draft_confirm_desc({
                count: String(selectedIds.size),
              })
        }
        confirmLabel={m.admin_posts_batch_confirm_btn()}
        isLoading={batchMutation.isPending}
      />
    </div>
  );
}

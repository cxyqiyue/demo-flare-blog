import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { sessionQuery } from "@/features/auth/queries";
import { sessionQueryIdentity } from "@/features/auth/session-query-cache";
import { mediaInfiniteQueryOptions } from "@/features/media/queries";
import { useDebounce } from "@/hooks/use-debounce";
import { authClient } from "@/lib/auth/auth.client";

/**
 * Simplified media hook for the insert modal (no delete/selection logic)
 */
export function useMediaPicker({ enabled = true }: { enabled?: boolean } = {}) {
  const { data: session, isPending: isSessionPending } =
    authClient.useSession();
  const viewer = isSessionPending ? null : sessionQueryIdentity(session?.user);
  const { data: verifiedSession } = useQuery({
    ...sessionQuery,
    enabled: enabled && viewer !== null && session?.user.role !== "admin",
  });
  const canReadMedia =
    enabled &&
    viewer !== null &&
    (session?.user.role === "admin" ||
      (verifiedSession?.user.id === session?.user.id &&
        verifiedSession?.user.isSuperAdmin === true));
  // Search State
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery, 300);

  // Infinite Query for media list (images only)
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isPending } =
    useInfiniteQuery({
      ...mediaInfiniteQueryOptions(viewer, debouncedSearch),
      enabled: canReadMedia,
    });

  // Flatten all pages and filter to images only. Disabled observers can retain
  // cached data, so also gate the exposed items and imperative pagination.
  const mediaItems = useMemo(() => {
    if (!canReadMedia) return [];
    const items = data?.pages.flatMap((page) => page.items) ?? [];
    return items.filter((m) => m.mimeType.startsWith("image/"));
  }, [canReadMedia, data]);

  // Load more handler - memoized to prevent IntersectionObserver recreation
  const loadMore = useCallback(() => {
    if (canReadMedia && !isFetchingNextPage && hasNextPage) {
      fetchNextPage();
    }
  }, [canReadMedia, isFetchingNextPage, hasNextPage, fetchNextPage]);

  return {
    mediaItems,
    searchQuery,
    setSearchQuery,
    loadMore,
    hasMore: canReadMedia && hasNextPage,
    isLoadingMore: canReadMedia && isFetchingNextPage,
    isPending: canReadMedia && isPending,
    viewerIdentity: viewer,
  };
}

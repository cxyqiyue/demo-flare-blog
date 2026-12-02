import { queryOptions } from "@tanstack/react-query";
import {
  getMomentLikeStateFn,
  getPublicMomentsPageFn,
} from "../api/moments.user.api";

export const MOMENTS_KEYS = {
  all: ["moments"] as const,
  list: ["moments", "list"] as const,
  publicPage: ["moments", "public-page"] as const,
  userLikeState: ["moments", "user-like-state"] as const,
};

export function publicMomentsPageQuery(filters: {
  offset: number;
  limit: number;
}) {
  return queryOptions({
    queryKey: [...MOMENTS_KEYS.publicPage, filters.offset, filters.limit],
    queryFn: () => getPublicMomentsPageFn({ data: filters }),
  });
}

/** Identity belongs only in this private client query key, never the public page. */
export function momentLikeStateQuery(
  userId: string | null,
  momentIds: number[],
) {
  const ids = [...new Set(momentIds)].sort((a, b) => a - b);
  return queryOptions({
    queryKey: [...MOMENTS_KEYS.userLikeState, userId, ids],
    queryFn: () => getMomentLikeStateFn({ data: { momentIds: ids } }),
    enabled: Boolean(userId) && ids.length > 0,
    staleTime: 0,
  });
}

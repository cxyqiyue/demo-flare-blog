import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import {
  getLinkedMediaKeysFn,
  getMediaDirectoryFn,
  getMediaFn,
  getTotalMediaSizeFn,
} from "../api/media.api";

export const MEDIA_KEYS = {
  all: ["media"] as const,

  // Parent keys (static arrays for prefix invalidation)
  lists: ["media", "list"] as const,
  directory: ["media", "directory"] as const,
  totalSize: ["media", "total-size"] as const,
  linked: ["media", "linked-keys"] as const,

  // Child keys (functions for specific queries)
  list: (search: string = "", unusedOnly: boolean = false) =>
    ["media", "list", search, unusedOnly] as const,
  dir: (folder: string, search: string, unusedOnly: boolean) =>
    ["media", "directory", folder, search, unusedOnly] as const,
  linkedKeys: (keys: string) => ["media", "linked-keys", keys] as const,
  linkedPosts: (key: string) => ["media", "linked-posts", key] as const,
  listForViewer: (viewer: string | null, search = "", unusedOnly = false) =>
    [...MEDIA_KEYS.list(search, unusedOnly), "viewer", viewer] as const,
};

export function mediaInfiniteQueryOptions(
  viewer: string | null,
  search: string = "",
  unusedOnly: boolean = false,
) {
  return infiniteQueryOptions({
    queryKey: MEDIA_KEYS.listForViewer(viewer, search, unusedOnly),
    enabled: viewer !== null,
    queryFn: ({ pageParam, signal }) =>
      getMediaFn({
        data: {
          cursor: pageParam,
          search: search || undefined,
          unusedOnly: unusedOnly || undefined,
        },
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialPageParam: undefined as number | undefined,
  });
}

export function mediaDirectoryQuery(
  folder: string,
  search: string,
  unusedOnly: boolean,
) {
  return queryOptions({
    queryKey: MEDIA_KEYS.dir(folder, search, unusedOnly),
    queryFn: () =>
      getMediaDirectoryFn({
        data: {
          folder: folder || undefined,
          search: search || undefined,
          unusedOnly: unusedOnly || undefined,
        },
      }),
  });
}

export function linkedMediaKeysQuery(keys: Array<string>) {
  // Stable key for linked media; use joined keys to avoid referential changes
  const joinedKeys = keys.join("|");
  return queryOptions({
    queryKey: MEDIA_KEYS.linkedKeys(joinedKeys),
    queryFn: () => getLinkedMediaKeysFn({ data: { keys } }),
    staleTime: 30000,
  });
}

export const totalMediaSizeQuery = queryOptions({
  queryKey: MEDIA_KEYS.totalSize,
  queryFn: () => getTotalMediaSizeFn(),
});

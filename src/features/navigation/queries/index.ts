import { queryOptions } from "@tanstack/react-query";
import { getAdminNavigationDataFn } from "../api/navigation.admin.api";
import { getNavigationPublicDataFn } from "../api/navigation.user.api";

export const NAVIGATION_KEYS = {
  all: ["navigation"] as const,
  publicData: ["navigation", "public"] as const,
  admin: ["navigation", "admin"] as const,
  publicForViewer: (viewer: string | null) =>
    ["navigation", "public", "viewer", viewer] as const,
  adminForViewer: (viewer: string | null, ownerId?: string) =>
    ["navigation", "admin", ownerId ?? "self", "viewer", viewer] as const,
};

export function navigationPublicDataQuery(viewer: string | null) {
  return queryOptions({
    queryKey: NAVIGATION_KEYS.publicForViewer(viewer),
    queryFn: ({ signal }) => getNavigationPublicDataFn({ signal }),
    staleTime: 5 * 60 * 1000,
  });
}

export function navigationAdminDataQuery(
  viewer: string | null,
  ownerId?: string,
) {
  return queryOptions({
    queryKey: NAVIGATION_KEYS.adminForViewer(viewer, ownerId),
    queryFn: ({ signal }) =>
      getAdminNavigationDataFn({ data: { ownerId }, signal }),
    enabled: viewer !== null,
    staleTime: 30 * 1000,
  });
}

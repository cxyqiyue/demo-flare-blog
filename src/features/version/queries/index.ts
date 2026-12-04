import { queryOptions } from "@tanstack/react-query";
import { checkUpdateFn } from "../api/version.api";
import { VERSION_CACHE_KEYS } from "../version.schema";

export const VERSION_KEYS = {
  all: ["version"] as const,
  updateCheck: VERSION_CACHE_KEYS.updateCheck,
};

export const updateCheckQuery = queryOptions({
  queryKey: [...VERSION_KEYS.updateCheck, __BUILD_REPOSITORY__, __BUILD_SHA__],
  queryFn: () => checkUpdateFn(),
  staleTime: 60_000,
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
});

import { queryOptions } from "@tanstack/react-query";
import { getSystemSettingsFn } from "../api/config.api";
import { getSiteConfigFn, getSiteDomainFn } from "../api/site.api";

export const CONFIG_KEYS = {
  all: ["config"] as const,

  // Leaf keys (static arrays - no child queries)
  system: ["config", "system"] as const,
  site: ["config", "site"] as const,
  siteDomain: ["config", "siteDomain"] as const,
};

export const systemConfigQuery = queryOptions({
  queryKey: CONFIG_KEYS.system,
  queryFn: () => getSystemSettingsFn(),
});

export const siteConfigQuery = queryOptions({
  queryKey: CONFIG_KEYS.site,
  queryFn: () => getSiteConfigFn(),
});

export const siteDomainQuery = queryOptions({
  queryKey: CONFIG_KEYS.siteDomain,
  queryFn: () => getSiteDomainFn(),
});

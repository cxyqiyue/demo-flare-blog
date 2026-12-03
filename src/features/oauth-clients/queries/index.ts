import { queryOptions } from "@tanstack/react-query";
import { getOAuthConnectionsFn } from "../api/oauth-clients.admin.api";

export const OAUTH_CONNECTION_KEYS = {
  all: ["oauth-connections"] as const,
  list: ["oauth-connections", "list"] as const,
  byUser: (userId: string | undefined) => ["oauth-connections", "list", userId] as const,
};

export const oauthConnectionsQuery = (userId: string | undefined) => queryOptions({
  queryKey: OAUTH_CONNECTION_KEYS.byUser(userId),
  enabled: !!userId,
  queryFn: () => getOAuthConnectionsFn(),
});

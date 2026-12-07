import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import theme from "@theme";
import { z } from "zod";
import {
  searchDocsQueryOptions,
  searchMetaQuery,
} from "@/features/search/queries";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";
import { m } from "@/paraglide/messages";

const searchSchema = z.object({
  q: z.string().optional(),
});

export const Route = createFileRoute("/_public/search")({
  validateSearch: searchSchema,
  component: SearchRoute,
  loader: () => ({ title: m.search_title() }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title }],
  }),
});

function SearchRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const urlQuery = search.q ?? "";
  const [query, setQuery, cancelPendingQuery] = useUrlSearchInput(
    search.q,
    (value) => {
      navigate({ search: { q: value || undefined }, replace: true });
    },
  );

  const metaQuery = useQuery({
    ...searchMetaQuery,
    staleTime: 5 * 60 * 1000,
  });
  const searchQuery = useQuery({
    ...searchDocsQueryOptions(urlQuery, metaQuery.data?.version || "init"),
    enabled: urlQuery.trim().length > 0 && !!metaQuery.data?.version,
  });
  const hasQuery = query.trim().length > 0;
  const isDraftAhead = query !== urlQuery;
  const isSearching =
    hasQuery &&
    (isDraftAhead ||
      metaQuery.isPending ||
      metaQuery.isFetching ||
      searchQuery.isFetching);
  const isError =
    hasQuery &&
    !isDraftAhead &&
    !isSearching &&
    (metaQuery.isError || searchQuery.isError);
  // Never present a response for the URL's previous query under a newer draft.
  const results =
    hasQuery && !isDraftAhead && !isError ? (searchQuery.data ?? []) : [];

  return (
    <theme.SearchPage
      query={query}
      results={results}
      isSearching={isSearching}
      isError={isError}
      onRetry={() => {
        if (metaQuery.isError || !metaQuery.data?.version)
          void metaQuery.refetch();
        else void searchQuery.refetch();
      }}
      onQueryChange={setQuery}
      onQueryCompositionStart={cancelPendingQuery}
      onSelectPost={(slug) => navigate({ to: "/post/$slug", params: { slug } })}
      onBack={() => navigate({ to: "/" })}
    />
  );
}

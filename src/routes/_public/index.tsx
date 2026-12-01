import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import theme from "@theme";
import { useEffect } from "react";
import { z } from "zod";
import { siteDomainQuery } from "@/features/config/queries";
import { publicPostsPageQuery } from "@/features/posts/queries";
import { buildCanonicalUrl, canonicalLink } from "@/lib/seo";

const { postsPerPage, paginatePinned } = theme.config.home;

const searchSchema = z.object({
  page: z.coerce.number().int().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/_public/")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ context, deps }) => {
    const offset = (deps.page - 1) * postsPerPage;
    const [pageData, domain] = await Promise.all([
      context.queryClient.ensureQueryData(
        publicPostsPageQuery({ offset, limit: postsPerPage, paginatePinned }),
      ),
      context.queryClient.ensureQueryData(siteDomainQuery),
    ]);

    const lastPage = Math.max(1, Math.ceil(pageData.total / postsPerPage));
    if (deps.page > lastPage)
      throw redirect({
        to: "/",
        search: { page: lastPage > 1 ? lastPage : undefined },
        replace: true,
      });
    return {
      canonicalHref: buildCanonicalUrl(domain, "/"),
    };
  },
  head: ({ loaderData }) => ({
    links: [canonicalLink(loaderData?.canonicalHref ?? "/")],
  }),
  pendingComponent: HomePageSkeleton,
  component: HomeRoute,
});

function HomeRoute() {
  const navigate = useNavigate({ from: Route.fullPath });
  const { page } = Route.useSearch();
  const currentPage = page ?? 1;
  const offset = (currentPage - 1) * postsPerPage;

  const { data: pageData } = useSuspenseQuery(
    publicPostsPageQuery({ offset, limit: postsPerPage, paginatePinned }),
  );

  const lastPage = Math.max(1, Math.ceil(pageData.total / postsPerPage));
  useEffect(() => {
    if (currentPage > lastPage)
      void navigate({
        search: { page: lastPage > 1 ? lastPage : undefined },
        replace: true,
      });
  }, [currentPage, lastPage, navigate]);

  const handlePageChange = (nextPage: number) => {
    navigate({
      search: { page: nextPage > 1 ? nextPage : undefined },
    });
  };

  return (
    <theme.HomePage
      posts={pageData.items}
      page={currentPage}
      pageSize={postsPerPage}
      total={pageData.total}
      hasPrevPage={pageData.hasPrevPage}
      hasNextPage={pageData.hasNextPage}
      onPageChange={handlePageChange}
    />
  );
}

function HomePageSkeleton() {
  return <theme.HomePageSkeleton />;
}

import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import theme from "@theme";
import { sessionQuery } from "@/features/auth/queries";
import { sessionQueryIdentity } from "@/features/auth/session-query-cache";
import type { NavigationPublicData } from "@/features/navigation/navigation.schema";
import {
  navigationAdminDataQuery,
  navigationPublicDataQuery,
} from "@/features/navigation/queries";
import { authClient } from "@/lib/auth/auth.client";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_public/navigation")({
  component: NavigationPage,
  loader: async ({ context }) => {
    const session = await context.queryClient.fetchQuery({
      ...sessionQuery,
      staleTime: 0,
    });
    await context.queryClient.ensureQueryData(
      navigationPublicDataQuery(sessionQueryIdentity(session?.user)),
    );

    return {
      title: m.navigation_title(),
      description: m.navigation_desc(),
    };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.title,
      },
      {
        name: "description",
        content: loaderData?.description,
      },
    ],
  }),
  pendingComponent: theme.NavigationPageSkeleton,
});

export function NavigationPage() {
  const { data: session, isPending: isSessionPending } =
    authClient.useSession();
  const viewer = isSessionPending ? null : sessionQueryIdentity(session?.user);
  const isAdmin = !isSessionPending && session?.user.role === "admin";
  const publicQuery = useQuery({
    ...navigationPublicDataQuery(viewer),
    enabled: !isSessionPending,
  });

  // 书签数据仅管理员可访问，未登录/普通用户不会请求
  const adminQuery = useQuery({
    ...navigationAdminDataQuery(viewer),
    enabled: isAdmin,
  });
  const adminData = isAdmin ? adminQuery.data : undefined;

  const publicData = publicQuery.data;
  if (isSessionPending || (publicQuery.isPending && !adminData))
    return <theme.NavigationPageSkeleton />;

  const data: NavigationPublicData =
    isAdmin && adminData
      ? adminData
      : { engines: publicData?.engines ?? [], folders: [], bookmarks: [] };

  return (
    <theme.NavigationPage
      data={data}
      isAdmin={isAdmin}
      showBookmarks={isAdmin && !!adminData}
      publicState={{
        isPending: publicQuery.isPending || publicQuery.isFetching,
        isError: publicQuery.isError,
        onRetry: () => {
          void publicQuery.refetch();
        },
      }}
      bookmarksState={{
        isPending: isAdmin && (adminQuery.isPending || adminQuery.isFetching),
        isError: isAdmin && adminQuery.isError,
        onRetry: () => {
          if (isAdmin) void adminQuery.refetch();
        },
      }}
    />
  );
}

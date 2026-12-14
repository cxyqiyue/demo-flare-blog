import { createFileRoute, redirect } from "@tanstack/react-router";
import { sessionQuery } from "@/features/auth/queries";
import { CategoryManager } from "@/features/categories/components/category-manager";
import { categoriesManageQueryOptions } from "@/features/categories/queries";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/admin/categories/")({
  ssr: "data-only",
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (!session) throw redirect({ to: "/login" });
    if (session.user.role !== "admin" && session.user.isSuperAdmin !== true) {
      throw redirect({ to: "/" });
    }
    return { session };
  },
  component: CategoryManagerRoute,
  loader: async ({ context }) => {
    await context.queryClient.prefetchQuery(categoriesManageQueryOptions);
    return { title: m.admin_categories_title() };
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
});

function CategoryManagerRoute() {
  const { session } = Route.useRouteContext();
  return <CategoryManager canManage={session.user.isSuperAdmin === true} />;
}

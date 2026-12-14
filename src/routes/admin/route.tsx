import {
  createFileRoute,
  Link,
  Outlet,
  redirect,
  useRouterState,
} from "@tanstack/react-router";
import { ArrowUpRight, Menu, Settings } from "lucide-react";
import { useCallback, useState } from "react";
import { getAdminRouteAccess } from "@/components/admin/admin-route-access";
import { SideBar } from "@/components/admin/side-bar";
import { Breadcrumbs } from "@/components/breadcrumbs";
import Toaster from "@/components/ui/toaster";
import { sessionQuery } from "@/features/auth/queries";
import { CACHE_CONTROL } from "@/lib/constants";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
// 管理后台跟随当前激活主题（THEME 变量），使用当前主题的样式
import "@theme/styles/index.css";
import "@/styles/admin.css";

export const Route = createFileRoute("/admin")({
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);

    const access = getAdminRouteAccess(session?.user, location.pathname);
    if (!session || access === "login") {
      throw redirect({ to: "/login" });
    }
    if (access === "home") {
      throw redirect({ to: "/" });
    }

    return { session };
  },
  component: AdminLayout,
  loader: () => ({
    title: m.admin_layout_title(),
  }),
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.title,
      },
    ],
  }),
  headers: () => {
    return CACHE_CONTROL.private;
  },
});

function AdminLayout() {
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const { session } = Route.useRouteContext();
  const isWriting = useRouterState({
    select: (state) => state.location.pathname.startsWith("/admin/posts/edit/"),
  });
  const closeMobileSidebar = useCallback(
    () => setIsMobileSidebarOpen(false),
    [],
  );

  if (session.user.role !== "admin" && !session.user.isSuperAdmin) {
    return (
      <main className="min-h-dvh bg-background p-4 text-foreground sm:p-8">
        <div className="mx-auto max-w-4xl space-y-5">
          <Link
            to="/"
            className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowUpRight size={16} />
            {m.admin_layout_back_to_site()}
          </Link>
          <Outlet />
        </div>
        <Toaster />
      </main>
    );
  }

  if (isFuwari) {
    return (
      <div className="admin-layout fuwari-admin relative h-dvh overflow-hidden bg-(--fuwari-page-bg) flex font-sans">
        <SideBar
          isMobileSidebarOpen={isMobileSidebarOpen}
          closeMobileSidebar={closeMobileSidebar}
        />

        {/* Main Content Area — same frame skeleton as default theme */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Top Header: solid bar (not a card), matches default's frame */}
          <header className="h-20 border-b border-border/30 bg-(--fuwari-card-bg) flex items-center justify-between gap-4 px-4 sm:px-6 md:px-10 sticky top-0 z-30 shrink-0 overflow-x-auto overscroll-x-contain">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setIsMobileSidebarOpen(true)}
                className="lg:hidden fuwari-btn-regular rounded-lg h-10 w-10 shrink-0 active:scale-90 hover:text-(--fuwari-primary) transition-colors"
                aria-label={m.admin_layout_open_navigation()}
              >
                <Menu size={18} strokeWidth={1.5} />
              </button>
              <Breadcrumbs />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Link
                to="/admin/settings"
                className="fuwari-btn-regular rounded-lg h-10 w-10 active:scale-90 hover:text-(--fuwari-primary) transition-colors"
                title={m.admin_layout_settings()}
                aria-label={m.admin_layout_settings()}
              >
                <Settings size={18} strokeWidth={1.5} />
              </Link>
              <Link
                to="/"
                className="fuwari-btn-regular rounded-lg h-10 pl-3 pr-4 flex items-center gap-2 text-sm font-medium fuwari-text-75 hover:text-(--fuwari-primary) transition-colors"
              >
                <ArrowUpRight size={16} strokeWidth={1.5} />
                <span>{m.admin_layout_back_to_site()}</span>
              </Link>
            </div>
          </header>

          {/* Content Scroll: inner scrolling region, spacious padding */}
          <div className="flex-1 min-h-0 overflow-y-auto p-6 md:p-12 custom-scrollbar">
            <div className="mx-auto max-w-7xl flex flex-col gap-5 lg:gap-6 fuwari-onload-animation">
              <Outlet />
            </div>
          </div>
        </main>
        <Toaster />
      </div>
    );
  }

  if (isFlare) {
    return (
      <div
        className={`flare-admin admin-layout flex h-dvh overflow-hidden bg-(--flare-ground) font-sans text-foreground${isWriting ? " flare-admin-writing" : ""}`}
      >
        <SideBar
          isMobileSidebarOpen={isMobileSidebarOpen}
          closeMobileSidebar={closeMobileSidebar}
        />

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flare-admin-topbar z-30 flex h-16 shrink-0 items-center justify-between gap-4 bg-(--flare-ground)/85 px-4 backdrop-blur-xl sm:px-6 md:px-8">
            <div className="flex min-w-0 items-center gap-2">
              <button
                onClick={() => setIsMobileSidebarOpen(true)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border/70 bg-(--flare-surface) text-muted-foreground shadow-[0_1px_2px_rgb(15_23_42/0.05)] transition-colors hover:text-foreground lg:hidden"
                aria-label={m.admin_layout_open_navigation()}
              >
                <Menu size={17} strokeWidth={1.75} />
              </button>
              <div className="no-scrollbar min-w-0 overflow-x-auto">
                <Breadcrumbs />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {session.user.isSuperAdmin ? (
                <Link
                  to="/admin/settings"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-(--flare-surface) text-muted-foreground shadow-[0_1px_2px_rgb(15_23_42/0.05)] transition-colors hover:text-foreground"
                  title={m.admin_layout_settings()}
                  aria-label={m.admin_layout_settings()}
                >
                  <Settings size={16} strokeWidth={1.75} />
                </Link>
              ) : null}
              <Link
                to="/"
                aria-label={m.admin_layout_back_to_site()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border/70 bg-(--flare-surface) px-3 text-sm font-medium text-muted-foreground shadow-[0_1px_2px_rgb(15_23_42/0.05)] transition-colors hover:text-foreground"
              >
                <span className="hidden sm:inline">
                  {m.admin_layout_back_to_site()}
                </span>
                <ArrowUpRight size={14} strokeWidth={1.75} />
              </Link>
            </div>
          </header>

          <div className="flare-admin-content-scroll custom-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-1 sm:px-6 md:px-8">
            <div className="flare-enter mx-auto flex w-full max-w-[1400px] flex-col gap-4">
              <Outlet />
            </div>
          </div>
        </main>
        <Toaster />
      </div>
    );
  }

  return (
    <div className="h-dvh overflow-hidden bg-muted/20 text-foreground flex relative font-sans admin-layout admin-layout-flare">
      <SideBar
        isMobileSidebarOpen={isMobileSidebarOpen}
        closeMobileSidebar={closeMobileSidebar}
      />

      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        <header className="h-16 md:h-18 border-b border-border/50 bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/70 flex items-center justify-between gap-4 px-4 sm:px-6 md:px-8 sticky top-0 z-30 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setIsMobileSidebarOpen(true)}
              className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border/60 bg-background hover:bg-muted/60 transition-colors text-foreground"
              aria-label={m.admin_layout_open_navigation()}
            >
              <Menu size={18} strokeWidth={1.75} />
            </button>
            <div className="min-w-0 overflow-x-auto no-scrollbar">
              <Breadcrumbs />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/admin/settings"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border/60 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
              title={m.admin_layout_settings()}
              aria-label={m.admin_layout_settings()}
            >
              <Settings size={16} strokeWidth={1.75} />
            </Link>
            <Link
              to="/"
              aria-label={m.admin_layout_back_to_site()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/60 bg-background px-3 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
            >
              <span className="hidden sm:inline">
                {m.admin_layout_back_to_site()}
              </span>
              <ArrowUpRight size={14} strokeWidth={1.75} />
            </Link>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6 lg:p-8 custom-scrollbar">
          <div className="max-w-7xl mx-auto w-full">
            <Outlet />
          </div>
        </div>
      </main>
      <Toaster />
    </div>
  );
}

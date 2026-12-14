import { createFileRoute } from "@tanstack/react-router";
import { User } from "lucide-react";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommentModerationTable } from "@/features/comments/components/admin/comment-moderation-table";
import {
  FlareAdminHeader,
  FlareAdminPanel,
} from "@/features/theme/themes/flare/components/admin/page";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";
import { requireSuperAdminRoute } from "@/lib/auth/route-guards";
import type { CommentStatus } from "@/lib/db/schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

const searchSchema = z.object({
  status: z
    .enum(["pending", "published", "blocked", "deleted", "verifying", "ALL"])
    .optional()
    .default("pending")
    .catch("pending"),
  userName: z.string().optional(),
  page: z.number().optional().default(1).catch(1),
});

export const Route = createFileRoute("/admin/comments/")({
  ssr: false,
  validateSearch: searchSchema,
  beforeLoad: requireSuperAdminRoute,
  component: CommentAdminPage,
  loader: () => {
    return {
      title: m.comments_admin_title(),
    };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.title,
      },
    ],
  }),
});

function CommentAdminPage() {
  const { status, userName, page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [searchInput, setSearchInput] = useUrlSearchInput(userName, (value) => {
    void navigate({
      search: (prev: ReturnType<typeof Route.useSearch>) => ({
        ...prev,
        userName: value || undefined,
        page: 1,
      }),
    });
  });

  const handleStatusChange = (newStatus: string) => {
    navigate({
      search: (prev: ReturnType<typeof Route.useSearch>) => ({
        ...prev,
        status: newStatus as CommentStatus | "ALL",
        page: 1,
      }),
    });
  };

  const currentStatus: CommentStatus | undefined =
    status === "ALL" ? undefined : status;
  const tabs = [
    { key: "pending", label: m.comments_tab_pending() },
    { key: "published", label: m.comments_tab_published() },
    { key: "blocked", label: m.comments_tab_blocked() },
    { key: "deleted", label: m.comments_tab_deleted() },
    { key: "ALL", label: m.comments_tab_all() },
  ];

  if (isFlare) {
    return (
      <div className="space-y-5 pb-12">
        <FlareAdminHeader
          title={m.comments_admin_title()}
          description={m.comments_admin_tag()}
        />
        <FlareAdminPanel>
          <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <nav
              aria-label={m.comments_th_status()}
              className="flex max-w-full flex-wrap gap-2"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={status === tab.key}
                  onClick={() => handleStatusChange(tab.key)}
                  className={`rounded-xl px-3 py-2 text-sm transition-colors ${status === tab.key ? "bg-primary/10 text-primary font-semibold" : "text-muted-foreground hover:bg-muted"}`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
            <label className="w-full min-w-0 lg:max-w-72">
              <Input
                type="search"
                aria-label={m.comments_admin_search()}
                placeholder={m.comments_admin_search()}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                className="w-full min-w-0"
              />
            </label>
          </div>
        </FlareAdminPanel>
        <FlareAdminPanel>
          <CommentModerationTable
            key={`${status}:${userName ?? ""}:${page}`}
            status={currentStatus}
            userName={userName}
            page={page}
          />
        </FlareAdminPanel>
      </div>
    );
  }

  if (isFuwari) {
    return (
      <FuwariCommentAdminPage
        tabs={tabs}
        status={status}
        currentStatus={currentStatus}
        userName={userName}
        page={page}
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        handleStatusChange={handleStatusChange}
      />
    );
  }

  return (
    <div className="space-y-8 pb-20 animate-in fade-in slide-in-from-bottom-4 duration-1000">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-8 border-b border-border/30 pb-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-serif font-medium tracking-tight text-foreground">
            {m.comments_admin_title()}
          </h1>
          <div className="flex items-center gap-2">
            <p className="text-xs font-mono tracking-widest text-muted-foreground uppercase">
              {m.comments_admin_tag()}
            </p>
          </div>
        </div>

        {/* User Search */}
        <div className="relative w-full md:w-64 group">
          <User className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground w-3.5 h-3.5 transition-colors group-focus-within:text-foreground" />
          <Input
            placeholder={m.comments_admin_search()}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="pl-9 h-9 border-b border-border/50 bg-transparent rounded-none font-mono text-xs focus:border-foreground transition-all"
          />
        </div>
      </div>

      <div className="space-y-8">
        {/* Navigation & Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <nav className="flex items-center gap-8 overflow-x-auto overscroll-x-contain no-scrollbar max-w-full">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => handleStatusChange(tab.key)}
                className={`
                  relative shrink-0 text-[10px] uppercase tracking-[0.2em] transition-all whitespace-nowrap font-mono
                  ${
                    status === tab.key
                      ? "text-foreground font-bold"
                      : "text-muted-foreground hover:text-foreground"
                  }
                `}
              >
                {status === tab.key ? `[ ${tab.label} ]` : tab.label}
              </button>
            ))}
          </nav>
        </div>

        {/* Content Area - Minimal background, focus on content */}
        <div className="min-h-100">
          <CommentModerationTable
            status={currentStatus}
            userName={userName}
            page={page}
          />
        </div>
      </div>
    </div>
  );
}

function FuwariCommentAdminPage({
  tabs,
  status,
  currentStatus,
  userName,
  page,
  searchInput,
  onSearchInputChange,
  handleStatusChange,
}: {
  tabs: Array<{ key: string; label: string }>;
  status: string;
  currentStatus: CommentStatus | undefined;
  userName?: string;
  page: number;
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  handleStatusChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {/* Header card: title + search + status tabs */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 space-y-5 fuwari-onload-animation">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="ml-6 min-w-0">
            <h1 className="relative text-xl sm:text-2xl font-bold fuwari-text-90">
              <span
                className="absolute -left-4 top-[6px] w-1 h-5 rounded-md"
                style={{ backgroundColor: "var(--fuwari-primary)" }}
              />
              {m.comments_admin_title()}
            </h1>
            <p className="text-sm fuwari-text-50 mt-1.5">
              {m.comments_admin_tag()}
            </p>
          </div>

          <div className="relative w-full md:w-72">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 fuwari-text-30 w-4 h-4 pointer-events-none" />
            <Input
              placeholder={m.comments_admin_search()}
              value={searchInput}
              onChange={(e) => onSearchInputChange(e.target.value)}
              className="pl-9 h-10"
            />
          </div>
        </div>

        <Tabs value={status} onValueChange={handleStatusChange}>
          <TabsList
            role="tablist"
            aria-label={m.comments_th_status()}
            onKeyDown={(event) => {
              if (
                ![
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Home",
                  "End",
                ].includes(event.key)
              )
                return;
              const tabs = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  '[role="tab"]:not(:disabled)',
                ),
              );
              const index = tabs.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              if (index < 0 || !tabs.length) return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index +
                        (["ArrowLeft", "ArrowUp"].includes(event.key)
                          ? -1
                          : 1) +
                        tabs.length) %
                      tabs.length;
              tabs[next]?.focus();
              tabs[next]?.click();
            }}
            className="no-scrollbar"
          >
            {tabs.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <div
        className="fuwari-onload-animation"
        style={{ animationDelay: "100ms" }}
      >
        <CommentModerationTable
          status={currentStatus}
          userName={userName}
          page={page}
        />
      </div>
    </div>
  );
}

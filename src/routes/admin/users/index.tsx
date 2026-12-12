import { createFileRoute } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import {
  FlareAdminHeader,
  FlareAdminPanel,
} from "@/features/theme/themes/flare/components/admin/page";
import { UserManagementTable } from "@/features/users/components/admin/user-management-table";
import { requireSuperAdminRoute } from "@/lib/auth/route-guards";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

const searchSchema = z.object({
  search: z.string().optional(),
  page: z.number().int().positive().optional().default(1).catch(1),
});

export const Route = createFileRoute("/admin/users/")({
  ssr: false,
  validateSearch: searchSchema,
  beforeLoad: requireSuperAdminRoute,
  component: UsersAdminPage,
  loader: () => {
    return {
      title: m.users_admin_title(),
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

function UsersAdminPage() {
  const { search, page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [searchInput, setSearchInput] = useUrlSearchInput(search, (value) => {
    void navigate({
      search: (prev: ReturnType<typeof Route.useSearch>) => ({
        ...prev,
        search: value || undefined,
        page: 1,
      }),
    });
  });

  if (isFlare) {
    return (
      <div className="flare-admin-page">
        <FlareAdminHeader
          title={m.users_admin_title()}
          description={m.users_admin_tag()}
        />
        <FlareAdminPanel>
          <Input
            type="search"
            aria-label={m.users_search_placeholder()}
            placeholder={m.users_search_placeholder()}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            className="w-full min-w-0 max-w-lg"
          />
        </FlareAdminPanel>
        <FlareAdminPanel>
          <UserManagementTable search={search} page={page} />
        </FlareAdminPanel>
      </div>
    );
  }

  if (isFuwari) {
    return (
      <FuwariUsersAdminPage
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        search={search}
        page={page}
      />
    );
  }

  return (
    <div className="space-y-8 pb-20 animate-in fade-in slide-in-from-bottom-4 duration-1000">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-8 border-b border-border/30 pb-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-serif font-medium tracking-tight text-foreground">
            {m.users_admin_title()}
          </h1>
          <div className="flex items-center gap-2">
            <p className="text-xs font-mono tracking-widest text-muted-foreground uppercase">
              {m.users_admin_tag()}
            </p>
          </div>
        </div>

        {/* User Search */}
        <div className="relative w-full md:w-64 group">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground w-3.5 h-3.5 transition-colors group-focus-within:text-foreground" />
          <Input
            aria-label={m.users_search_placeholder()}
            placeholder={m.users_search_placeholder()}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="pl-9 h-9 border-b border-border/50 bg-transparent rounded-none font-mono text-xs focus:border-foreground transition-all"
          />
        </div>
      </div>

      {/* Content Area */}
      <div className="min-h-100">
        <UserManagementTable search={search} page={page} />
      </div>
    </div>
  );
}

function FuwariUsersAdminPage({
  searchInput,
  onSearchInputChange,
  search,
  page,
}: {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  search?: string;
  page: number;
}) {
  return (
    <div className="flex flex-col gap-4">
      {/* Header card: title + search */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 space-y-5 fuwari-onload-animation">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="ml-6 min-w-0">
            <h1 className="relative text-xl sm:text-2xl font-bold fuwari-text-90">
              <span
                className="absolute -left-4 top-[6px] w-1 h-5 rounded-md"
                style={{ backgroundColor: "var(--fuwari-primary)" }}
              />
              {m.users_admin_title()}
            </h1>
            <p className="text-sm fuwari-text-50 mt-1.5">
              {m.users_admin_tag()}
            </p>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 fuwari-text-30 w-4 h-4 pointer-events-none" />
            <Input
              aria-label={m.users_search_placeholder()}
              placeholder={m.users_search_placeholder()}
              value={searchInput}
              onChange={(e) => onSearchInputChange(e.target.value)}
              className="pl-9 h-10"
            />
          </div>
        </div>
      </div>

      <div
        className="fuwari-onload-animation"
        style={{ animationDelay: "100ms" }}
      >
        <UserManagementTable search={search} page={page} />
      </div>
    </div>
  );
}

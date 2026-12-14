import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { sessionQuery } from "@/features/auth/queries";
import { getNavigationOwnerAccountsFn } from "@/features/navigation/api/navigation.admin.api";
import {
  FlareAdminHeader,
  FlareAdminPanel,
  FlareAdminState,
} from "@/features/theme/themes/flare/components/admin/page";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { BookmarkManager } from "./bookmark-manager";
import { EngineManager } from "./engine-manager";

export function NavigationAdminPage() {
  const [activeTab, setActiveTab] = useState<"engines" | "bookmarks">(
    "engines",
  );
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | undefined>(
    undefined,
  );

  const { data: session } = useQuery(sessionQuery);
  const isSuperAdmin = session?.user.isSuperAdmin === true;
  const myId = session?.user.id;

  // 仅超管需要账号列表来切换查看账号；普通管理员始终管理自己账号
  const {
    data: ownerAccounts,
    isPending: accountsPending,
    isError: accountsError,
    isFetching: accountsFetching,
    refetch: refetchAccounts,
  } = useQuery({
    queryKey: ["navigation", "owner-accounts"],
    queryFn: () => getNavigationOwnerAccountsFn(),
    enabled: isSuperAdmin,
  });

  const ownerId = isSuperAdmin ? selectedOwnerId : undefined;

  const tabs = [
    { key: "engines" as const, label: m.navigation_admin_tab_engines() },
    { key: "bookmarks" as const, label: m.navigation_admin_tab_bookmarks() },
  ];

  if (isFlare) {
    return (
      <div className="space-y-5 pb-12">
        <FlareAdminHeader
          title={m.navigation_admin_title()}
          description={m.navigation_admin_tag()}
          actions={
            isSuperAdmin ? (
              <label className="flex min-w-0 flex-col gap-1 text-sm sm:flex-row sm:items-center">
                <span className="shrink-0 text-muted-foreground">
                  {m.navigation_admin_account_label()}
                </span>
                <Select
                  disabled={accountsPending && !ownerAccounts}
                  value={selectedOwnerId ?? "__self__"}
                  onChange={(event) =>
                    setSelectedOwnerId(
                      event.target.value === "__self__"
                        ? undefined
                        : event.target.value,
                    )
                  }
                  className="min-h-10 max-w-full rounded-xl border border-border bg-background px-3 text-sm"
                >
                  {accountsPending ? (
                    <option value="">
                      {m.navigation_admin_account_switch()}…
                    </option>
                  ) : (
                    <>
                      <option value="__self__">
                        {m.navigation_admin_account_my()} (
                        {myAccountName(ownerAccounts, myId)})
                      </option>
                      {ownerAccounts
                        ?.filter((account) => account.id !== myId)
                        .map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.name} ({account.email})
                          </option>
                        ))}
                    </>
                  )}
                </Select>
              </label>
            ) : undefined
          }
        />
        {isSuperAdmin && accountsError ? (
          <FlareAdminState
            error
            busy={accountsFetching}
            title={m.request_error_unknown_title()}
            description={m.error_desc()}
            action={
              <Button
                type="button"
                variant="outline"
                disabled={accountsFetching}
                onClick={() => void refetchAccounts()}
              >
                {m.error_retry()}
              </Button>
            }
          />
        ) : null}
        <FlareAdminPanel>
          <nav className="flex flex-wrap gap-2">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={activeTab === tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`rounded-xl px-4 py-2 text-sm ${activeTab === tab.key ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-muted"}`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </FlareAdminPanel>
        <FlareAdminPanel>
          {activeTab === "engines" ? (
            <EngineManager ownerId={ownerId} />
          ) : (
            <BookmarkManager ownerId={ownerId} />
          )}
        </FlareAdminPanel>
      </div>
    );
  }

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div
          className="fuwari-card-base p-4 sm:p-5 md:p-6 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 fuwari-onload-animation"
          style={{ animationDelay: "100ms" }}
        >
          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-bold fuwari-text-90">
              {m.navigation_admin_title()}
            </h1>
            <p className="text-xs sm:text-sm fuwari-text-50">
              {m.navigation_admin_tag()}
            </p>
          </div>

          {/* 账号（owner）选择器：仅超管可见 */}
          {isSuperAdmin && (
            <div className="flex items-center gap-3">
              <label className="text-sm fuwari-text-50">
                {m.navigation_admin_account_label()}
              </label>
              <Select
                value={selectedOwnerId ?? myId ?? ""}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "__self__") {
                    setSelectedOwnerId(undefined);
                  } else {
                    setSelectedOwnerId(value);
                  }
                }}
                className="bg-(--fuwari-input-bg) border border-(--fuwari-input-border) rounded-xl px-3 py-2 text-sm fuwari-text-90 focus:border-(--fuwari-primary)/50 focus:outline-none transition-colors min-w-52"
              >
                {accountsPending ? (
                  <option value="">
                    {m.navigation_admin_account_switch()}…
                  </option>
                ) : (
                  <>
                    <option value="__self__">
                      {m.navigation_admin_account_my()} (
                      {myAccountName(ownerAccounts, myId)})
                    </option>
                    {ownerAccounts
                      ?.filter((account) => account.id !== myId)
                      .map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name} ({account.email})
                        </option>
                      ))}
                  </>
                )}
              </Select>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 fuwari-onload-animation"
          style={{ animationDelay: "150ms" }}
        >
          <nav className="flex items-center gap-1 rounded-xl bg-(--fuwari-btn-regular-bg) p-1 overflow-x-auto overscroll-x-contain no-scrollbar max-w-full">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "shrink-0 rounded-lg px-4 py-2 text-sm transition-colors whitespace-nowrap",
                  activeTab === tab.key
                    ? "bg-(--fuwari-primary)/10 text-(--fuwari-primary) font-semibold"
                    : "fuwari-text-75 hover:text-(--fuwari-primary)",
                )}
              >
                {tab.label}
              </button>
            ))}
          </nav>
          {ownerId && (
            <span className="text-sm fuwari-text-30">
              → {m.navigation_admin_account_switch()}
            </span>
          )}
        </div>

        {/* Content */}
        <div
          className="min-h-100 fuwari-onload-animation"
          style={{ animationDelay: "200ms" }}
        >
          {activeTab === "engines" ? (
            <EngineManager ownerId={ownerId} />
          ) : (
            <BookmarkManager ownerId={ownerId} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20 animate-in fade-in slide-in-from-bottom-4 duration-1000">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-8 border-b border-border/30 pb-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-serif font-medium tracking-tight text-foreground">
            {m.navigation_admin_title()}
          </h1>
          <div className="flex items-center gap-2">
            <p className="text-xs font-mono tracking-widest text-muted-foreground uppercase">
              {m.navigation_admin_tag()}
            </p>
          </div>
        </div>

        {/* 账号（owner）选择器：仅超管可见 */}
        {isSuperAdmin && (
          <div className="flex items-center gap-3">
            <label className="text-xs font-mono text-muted-foreground uppercase tracking-wider">
              {m.navigation_admin_account_label()}
            </label>
            <Select
              value={selectedOwnerId ?? myId ?? ""}
              onChange={(e) => {
                const value = e.target.value;
                if (value === "__self__") {
                  setSelectedOwnerId(undefined);
                } else {
                  setSelectedOwnerId(value);
                }
              }}
              className="bg-background border border-border/50 px-3 py-2 text-sm focus:border-foreground/60 focus:outline-none transition-colors min-w-52"
            >
              {accountsPending ? (
                <option value="">{m.navigation_admin_account_switch()}…</option>
              ) : (
                <>
                  <option value="__self__">
                    {m.navigation_admin_account_my()} (
                    {myAccountName(ownerAccounts, myId)})
                  </option>
                  {ownerAccounts
                    ?.filter((account) => account.id !== myId)
                    .map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name} ({account.email})
                      </option>
                    ))}
                </>
              )}
            </Select>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <nav className="flex items-center gap-8 overflow-x-auto overscroll-x-contain no-scrollbar max-w-full">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`
                relative shrink-0 text-[10px] uppercase tracking-[0.2em] transition-all whitespace-nowrap font-mono
                ${
                  activeTab === tab.key
                    ? "text-foreground font-bold"
                    : "text-muted-foreground hover:text-foreground"
                }
              `}
            >
              {activeTab === tab.key ? `[ ${tab.label} ]` : tab.label}
            </button>
          ))}
        </nav>
        {ownerId && (
          <span className="text-xs font-mono text-muted-foreground">→</span>
        )}
      </div>

      {/* Content */}
      <div className="min-h-100">
        {activeTab === "engines" ? (
          <EngineManager ownerId={ownerId} />
        ) : (
          <BookmarkManager ownerId={ownerId} />
        )}
      </div>
    </div>
  );
}

function myAccountName(
  ownerAccounts: { id: string; name: string; email: string }[] | undefined,
  myId?: string,
): string {
  if (!myId) return "";
  const mine = ownerAccounts?.find((account) => account.id === myId);
  return mine ? `${mine.name}` : "";
}

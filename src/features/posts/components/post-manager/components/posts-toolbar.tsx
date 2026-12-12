import { Select } from "@/components/ui/select";
import { ArrowUpDown, Filter, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import Dropdown from "@/components/ui/dropdown";
import { Input } from "@/components/ui/input";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import type { SortDirection, SortField, StatusFilter } from "../types";
import { STATUS_FILTERS } from "../types";

interface PostsToolbarProps {
  searchTerm: string;
  onSearchChange: (value: string) => void;
  status: StatusFilter;
  onStatusChange: (status: StatusFilter) => void;
  sortDir: SortDirection;
  sortBy: SortField;
  onSortUpdate: (update: { dir?: SortDirection; sortBy?: SortField }) => void;
  onResetFilters: () => void;
}

export function PostsToolbar({
  searchTerm,
  onSearchChange,
  status,
  onStatusChange,
  sortDir,
  sortBy,
  onSortUpdate,
  onResetFilters,
}: PostsToolbarProps) {
  const hasActiveFilters =
    status !== "ALL" ||
    sortDir !== "DESC" ||
    sortBy !== "updatedAt" ||
    searchTerm !== "";

  if (isFlare) {
    const labels = {
      ALL: m.admin_posts_filter_status(),
      PUBLISHED: m.admin_posts_filter_published(),
      DRAFT: m.admin_posts_filter_draft(),
      IN_PROGRESS: m.admin_posts_filter_in_progress(),
    };
    return (
      <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/60 bg-card p-4 xl:flex-row xl:items-center">
        <label className="relative min-w-0 w-full xl:max-w-xl xl:flex-1">
          <Search
            size={16}
            className="absolute left-3 top-3 text-muted-foreground"
          />
          <Input
            type="search"
            value={searchTerm}
            onChange={(event) => onSearchChange(event.target.value)}
            aria-label={m.admin_posts_search_placeholder()}
            placeholder={m.admin_posts_search_placeholder()}
            className="pl-9"
          />
        </label>
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:flex sm:flex-wrap xl:shrink-0">
          <Select
            aria-label={m.admin_posts_filter_status()}
            value={status}
            onChange={(event) =>
              onStatusChange(event.target.value as StatusFilter)
            }
            className="min-h-10 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm sm:w-48"
          >
            {STATUS_FILTERS.map((value) => (
              <option key={value} value={value}>
                {labels[value]}
              </option>
            ))}
          </Select>
          <Select
            aria-label={m.post_published_at()}
            value={sortBy}
            onChange={(event) =>
              onSortUpdate({ sortBy: event.target.value as SortField })
            }
            className="min-h-10 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm sm:w-48"
          >
            <option value="updatedAt">{m.post_last_updated()}</option>
            <option value="publishedAt">{m.post_published_at()}</option>
          </Select>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onSortUpdate({ dir: sortDir === "DESC" ? "ASC" : "DESC" })
            }
            aria-label={
              sortDir === "DESC"
                ? m.admin_sort_descending()
                : m.admin_sort_ascending()
            }
          >
            <ArrowUpDown size={16} />
            {sortDir === "DESC" ? "↓" : "↑"}
          </Button>
          {hasActiveFilters ? (
            <Button type="button" variant="ghost" onClick={onResetFilters}>
              {m.admin_posts_clear_filters()}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (isFuwari) {
    return (
      <div className="w-full fuwari-card-base p-3 sm:p-4">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center w-full">
          {/* Search Input Group */}
          <div className="relative flex-1">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 fuwari-text-30 pointer-events-none"
              size={16}
              strokeWidth={1.5}
            />
            <Input
              type="text"
              placeholder={m.admin_posts_search_placeholder()}
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full pl-9 pr-9"
            />
            {searchTerm && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onSearchChange("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-7 w-7"
                title={m.admin_posts_clear_filters()}
              >
                <X size={14} strokeWidth={1.5} />
              </Button>
            )}
          </div>

          {/* Filters Group */}
          <div className="flex items-center gap-2 flex-wrap lg:flex-nowrap">
            {/* 1. Status Filter */}
            <Dropdown
              align="left"
              trigger={
                <Button
                  variant="outline"
                  className={cn(
                    "h-10 gap-2 px-4",
                    status !== "ALL" &&
                      "border-(--fuwari-primary) text-(--fuwari-primary)",
                  )}
                >
                  <Filter size={14} strokeWidth={1.5} />
                  <span>
                    {
                      {
                        ALL: m.admin_posts_filter_status(),
                        PUBLISHED: m.admin_posts_filter_published(),
                        DRAFT: m.admin_posts_filter_draft(),
                        IN_PROGRESS: m.admin_posts_filter_in_progress(),
                      }[status]
                    }
                  </span>
                </Button>
              }
              items={STATUS_FILTERS.map((s) => ({
                label: {
                  ALL: m.admin_posts_filter_all(),
                  PUBLISHED: m.admin_posts_filter_published(),
                  DRAFT: m.admin_posts_filter_draft(),
                  IN_PROGRESS: m.admin_posts_filter_in_progress(),
                }[s],
                onClick: () => onStatusChange(s),
                isActive: status === s,
              }))}
            />

            {/* 2. Sort Dropdown */}
            <Dropdown
              align="right"
              trigger={
                <Button
                  variant="outline"
                  className={cn(
                    "h-10 gap-2 px-4",
                    (sortDir !== "DESC" || sortBy !== "updatedAt") &&
                      "border-(--fuwari-primary) text-(--fuwari-primary)",
                  )}
                >
                  <ArrowUpDown size={14} strokeWidth={1.5} />
                  <span>
                    {sortBy === "publishedAt"
                      ? m.admin_posts_sort_published()
                      : m.admin_posts_sort_updated()}
                  </span>
                </Button>
              }
              items={[
                {
                  label: m.admin_posts_sort_recent_pub(),
                  onClick: () =>
                    onSortUpdate({ sortBy: "publishedAt", dir: "DESC" }),
                  isActive: sortBy === "publishedAt" && sortDir === "DESC",
                },
                {
                  label: m.admin_posts_sort_recent_upd(),
                  onClick: () =>
                    onSortUpdate({ sortBy: "updatedAt", dir: "DESC" }),
                  isActive: sortBy === "updatedAt" && sortDir === "DESC",
                },
              ]}
            />

            {/* Reset Button */}
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="icon"
                onClick={onResetFilters}
                className="h-10 w-10 hover:text-destructive"
                title={m.admin_posts_clear_filters()}
              >
                <X size={16} strokeWidth={1.5} />
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row gap-4 mb-8 items-stretch lg:items-center w-full border-b border-border/30 pb-8">
      {/* Search Input Group */}
      <div className="relative flex-1 group">
        <Search
          className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground group-focus-within:text-foreground transition-colors"
          size={14}
          strokeWidth={1.5}
        />
        <Input
          type="text"
          placeholder={m.admin_posts_search_placeholder()}
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full pl-9 pr-9 h-10 bg-transparent border-border/30 hover:border-foreground/50 focus:border-foreground transition-all rounded-none font-sans text-sm shadow-none focus-visible:ring-0"
        />
        {searchTerm && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onSearchChange("")}
            className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 text-muted-foreground hover:text-foreground rounded-none"
          >
            <X size={14} />
          </Button>
        )}
      </div>

      {/* Filters Group */}
      <div className="flex items-center gap-3 flex-wrap lg:flex-nowrap">
        <div className="h-4 w-px bg-border/30 mx-2 hidden lg:block" />

        {/* 1. Status Filter */}
        <Dropdown
          align="left"
          trigger={
            <Button
              variant="outline"
              size="sm"
              className={`
                    h-10 border-border/30 hover:border-foreground
                    flex items-center gap-2 text-[11px] font-medium transition-all px-4 rounded-none shadow-none
                    ${
                      status !== "ALL"
                        ? "bg-foreground text-background border-foreground"
                        : "bg-transparent text-muted-foreground hover:text-foreground"
                    }
                `}
            >
              <Filter size={14} strokeWidth={1.5} />
              <span className="uppercase tracking-widest font-mono">
                {
                  {
                    ALL: m.admin_posts_filter_status(),
                    PUBLISHED: m.admin_posts_filter_published(),
                    DRAFT: m.admin_posts_filter_draft(),
                    IN_PROGRESS: m.admin_posts_filter_in_progress(),
                  }[status]
                }
              </span>
            </Button>
          }
          items={STATUS_FILTERS.map((s) => ({
            label: {
              ALL: m.admin_posts_filter_all(),
              PUBLISHED: m.admin_posts_filter_published(),
              DRAFT: m.admin_posts_filter_draft(),
              IN_PROGRESS: m.admin_posts_filter_in_progress(),
            }[s],
            onClick: () => onStatusChange(s),
            isActive: status === s,
            className: "font-mono",
          }))}
        />

        {/* 2. Sort Dropdown */}
        <Dropdown
          align="right"
          trigger={
            <Button
              variant="outline"
              size="sm"
              className={`
                    h-10 border-border/30 hover:border-foreground
                    flex items-center gap-2 text-[11px] font-medium transition-all px-4 rounded-none shadow-none
                    ${
                      sortDir !== "DESC" || sortBy !== "updatedAt"
                        ? "bg-foreground text-background border-foreground"
                        : "bg-transparent text-muted-foreground hover:text-foreground"
                    }
                `}
            >
              <ArrowUpDown size={14} strokeWidth={1.5} />
              <span className="uppercase tracking-widest font-mono">
                {sortBy === "publishedAt"
                  ? m.admin_posts_sort_published()
                  : m.admin_posts_sort_updated()}
              </span>
            </Button>
          }
          items={[
            {
              label: m.admin_posts_sort_recent_pub(),
              onClick: () =>
                onSortUpdate({ sortBy: "publishedAt", dir: "DESC" }),
              isActive: sortBy === "publishedAt" && sortDir === "DESC",
            },
            {
              label: m.admin_posts_sort_recent_upd(),
              onClick: () => onSortUpdate({ sortBy: "updatedAt", dir: "DESC" }),
              isActive: sortBy === "updatedAt" && sortDir === "DESC",
            },
          ].map((opt) => ({
            label: opt.label,
            onClick: opt.onClick,
            isActive: opt.isActive,
            className: "font-mono",
          }))}
        />

        {/* Reset Button */}
        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onResetFilters}
            className="h-10 w-10 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors rounded-none"
            title={m.admin_posts_clear_filters()}
          >
            <X size={16} strokeWidth={1.5} />
          </Button>
        )}
      </div>
    </div>
  );
}

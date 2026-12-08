import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { refreshCloudflareUsageFn } from "@/features/cloudflare-usage/api/cloudflare-usage.api";
import {
  formatCloudflareUpdatedAt,
  getCloudflareServiceDescription,
  getCloudflareServiceLabel,
} from "@/features/cloudflare-usage/cloudflare-usage.ui";
import {
  CF_USAGE_KEYS,
  cloudflareAlertQuery,
  cloudflareUsageQuery,
} from "@/features/cloudflare-usage/queries";
import {
  formatBytes,
  formatNumber,
} from "@/features/cloudflare-usage/service/cloudflare-usage.service";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

function getPercentageColor(pct: number) {
  if (pct >= 90) return isFlare ? "text-red-700 dark:text-red-300" : "text-red-500";
  if (pct >= 70) return isFlare ? "text-amber-800 dark:text-amber-300" : "text-amber-500";
  return "text-muted-foreground";
}

function getBarColor(pct: number) {
  if (pct >= 90) return "bg-red-500";
  if (pct >= 70) return "bg-amber-500";
  return "bg-foreground";
}

function formatValue(used: number, unit: string) {
  if (unit.includes("bytes")) return formatBytes(used);
  return formatNumber(used);
}

function formatLimit(limit: number, unit: string) {
  if (unit.includes("bytes")) return formatBytes(limit);
  return formatNumber(limit);
}

function UsageBar({
  percentage,
  className,
}: {
  percentage: number;
  className?: string;
}) {
  return (
    <div className={cn("h-1.5 w-full bg-muted/30 overflow-hidden", className)}>
      <div
        className={cn(
          "h-full transition-all duration-500",
          getBarColor(percentage),
        )}
        style={{ width: `${Math.min(percentage, 100)}%` }}
      />
    </div>
  );
}

function ServiceCard({
  service,
}: {
  service: {
    service: string;
    displayName: string;
    used: number;
    limit: number;
    unit: string;
    percentage: number;
    billingMetric?: string;
    error?: string;
  };
}) {
  if (service.error) {
    return (
      <div
        className={isFlare ? "min-w-0 space-y-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4 font-sans" : "space-y-3 p-4 border border-red-500/30 bg-red-500/5"}
        title={service.error}
      >
        <div className="flex items-center justify-between">
          <span className={isFlare ? "text-sm font-semibold leading-6 text-foreground" : "text-xs font-mono uppercase tracking-wider text-muted-foreground"}>
            {getCloudflareServiceLabel(service.service, service.displayName)}
          </span>
          <AlertTriangle size={12} className="text-red-500" />
        </div>
        <div className={isFlare ? "text-sm font-medium text-destructive" : "text-sm font-serif text-red-500"}>
          {m.cloudflare_usage_fetch_failed()}
        </div>
        <p className={isFlare ? "break-words text-sm leading-6 text-muted-foreground" : "text-[10px] text-muted-foreground line-clamp-2 break-all"}>
          {service.error}
        </p>
      </div>
    );
  }

  const description = getCloudflareServiceDescription(service.service);

  return (
    <div
      className={isFlare ? "min-w-0 space-y-3 rounded-xl border border-(--flare-border) bg-(--flare-surface-soft) p-4 font-sans" : "space-y-3 p-4 border border-border/20 bg-muted/10"}
      title={description}
    >
      <div className="flex items-center justify-between">
        <span className={isFlare ? "text-sm font-semibold leading-6 text-foreground" : "text-xs font-mono uppercase tracking-wider text-muted-foreground"}>
          {getCloudflareServiceLabel(service.service, service.displayName)}
        </span>
        <span
          className={cn(
            "text-xs font-mono",
            getPercentageColor(service.percentage),
          )}
        >
          {service.percentage.toFixed(1)}%
        </span>
      </div>

      {description && (
        <p className={isFlare ? "text-sm leading-6 text-muted-foreground" : "text-[10px] leading-relaxed text-muted-foreground line-clamp-2 min-h-[2em]"}>
          {description}
        </p>
      )}

      <UsageBar percentage={service.percentage} />

      <div className="flex items-baseline justify-between">
        <span className={isFlare ? "text-base font-semibold tabular-nums text-foreground" : "text-sm font-serif text-foreground"}>
          {formatValue(service.used, service.unit)}
        </span>
        <span className={isFlare ? "text-sm leading-6 text-muted-foreground" : "text-[10px] text-muted-foreground"}>
          / {formatLimit(service.limit, service.unit)}
        </span>
      </div>
    </div>
  );
}

export function CloudflareUsageDashboard() {
  const queryClient = useQueryClient();
  const { data, isLoading, isFetching, isError } = useQuery(cloudflareUsageQuery);
  const { data: alertData } = useQuery(cloudflareAlertQuery);

  // 强制刷新：删除服务端 KV 缓存后重新拉取 Cloudflare Analytics
  const refreshMutation = useMutation({
    mutationFn: () => refreshCloudflareUsageFn(),
    onSuccess: (fresh) => {
      queryClient.setQueryData(CF_USAGE_KEYS.usage, fresh);
      void queryClient.invalidateQueries({ queryKey: CF_USAGE_KEYS.all });
    },
  });

  const isRefreshing = refreshMutation.isPending || isFetching;

  const services = data?.services ?? [];
  const alertsCount = alertData?.alerts?.length ?? 0;

  if (isFuwari) {
    return (
      <FuwariCloudflareUsageDashboard
        isLoading={isLoading}
        services={services}
        isRefreshing={isRefreshing}
        alertsCount={alertsCount}
        fetchedAt={data?.fetchedAt}
        onRefresh={() => refreshMutation.mutate()}
      />
    );
  }

  if (isLoading) {
    if (isFlare) {
      return (
        <div role="status" aria-busy="true" className="flare-admin-panel space-y-4 font-sans">
          <div className="space-y-2">
            <Skeleton className="h-6 w-48 rounded-lg" />
            <Skeleton className="h-4 w-64 max-w-full rounded-lg" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="space-y-3 rounded-xl border border-(--flare-border) bg-(--flare-surface-soft) p-4">
                <div className="flex justify-between gap-3"><Skeleton className="h-5 w-28 rounded-md" /><Skeleton className="h-5 w-12 rounded-md" /></div>
                <Skeleton className="h-4 w-full rounded-md" />
                <Skeleton className="h-2 w-full rounded-full" />
                <div className="flex justify-between"><Skeleton className="h-5 w-16 rounded-md" /><Skeleton className="h-4 w-20 rounded-md" /></div>
              </div>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-36 border border-border/20 bg-muted/10 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (services.length === 0) {
    return (
      <div className={isFlare ? "flare-admin-panel flare-admin-state font-sans text-sm leading-6" : "flex items-center justify-center p-12 border border-border/20 bg-muted/10"} role={isFlare && isError ? "alert" : undefined}>
        <div className="space-y-2 text-center">
          <p className={isFlare ? "font-medium text-foreground" : "text-sm text-muted-foreground"}>
            {isFlare && isError ? m.cloudflare_usage_fetch_failed() : m.cloudflare_usage_empty()}
          </p>
          <p className={isFlare ? "text-sm leading-6 text-muted-foreground" : "text-xs text-muted-foreground"}>
            {isFlare && isError ? m.cloudflare_usage_retry_help() : m.cloudflare_usage_setup_hint()}
          </p>
          {isFlare && isError && (
            <Button type="button" variant="outline" onClick={() => refreshMutation.mutate()} disabled={isRefreshing}>
              <RefreshCw size={16} className={cn(isRefreshing && "animate-spin")} aria-hidden="true" />
              重试
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={isFlare ? "flare-admin-panel space-y-5 font-sans" : "space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-700"}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h3 className={isFlare ? "text-lg font-semibold tabular-nums text-foreground" : "text-lg font-serif font-medium text-foreground"}>
            {m.cloudflare_usage_title()}
          </h3>
          <p className={isFlare ? "text-sm leading-6 text-muted-foreground" : "text-xs text-muted-foreground"}>
            {m.cloudflare_usage_period()}
            {" · "}
            {m.cloudflare_usage_updated_at({
              time: formatCloudflareUpdatedAt(data?.fetchedAt),
            })}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {alertsCount > 0 && (
            <div className={isFlare ? "inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-2" : "flex items-center gap-2 px-3 py-1.5 border border-amber-500/30 bg-amber-500/10"}>
              <AlertTriangle size={12} className="text-amber-500" />
              <span className={isFlare ? "text-sm font-medium text-amber-800 dark:text-amber-300" : "text-xs text-amber-500 font-mono"}>
                {m.cloudflare_usage_above_threshold({ count: alertsCount })}
              </span>
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => refreshMutation.mutate()}
            disabled={isRefreshing}
            className={isFlare ? "gap-2" : "rounded-none border-border/30 text-xs font-mono uppercase tracking-wider"}
          >
            <RefreshCw
              size={12}
              className={cn("mr-2", isRefreshing && "animate-spin")}
            />
            {m.cloudflare_usage_refresh()}
          </Button>
        </div>
      </div>

      {/* Services Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {services.map((svc) => (
          <ServiceCard key={svc.service} service={svc} />
        ))}
      </div>

      {/* Chart */}
      {services.length > 0 && (
        <div className={isFlare ? "min-w-0 rounded-xl border border-(--flare-border) bg-(--flare-surface-soft) p-4 sm:p-5" : "border border-border/20 bg-muted/10 p-6"}>
          <h4 className={isFlare ? "mb-4 text-base font-semibold leading-7 text-foreground" : "text-sm font-medium text-foreground mb-4"}>
            {m.cloudflare_usage_comparison()}
          </h4>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={services.map((s) => ({
                  name: getCloudflareServiceLabel(s.service, s.displayName),
                  value: s.percentage,
                }))}
              >
                <defs>
                  <linearGradient
                    id="usageGradient"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="0%"
                      stopColor="hsl(var(--foreground))"
                      stopOpacity={0.1}
                    />
                    <stop
                      offset="100%"
                      stopColor="hsl(var(--foreground))"
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <XAxis dataKey="name" hide />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload?.length) {
                      const point = payload[0].payload;
                      return (
                        <div className={isFlare ? "rounded-xl border border-(--flare-border) bg-(--flare-surface-elevated) p-4 text-sm font-sans shadow-(--flare-shadow-float)" : "bg-background border border-border/50 p-3 text-xs shadow-none"}>
                          <div className={isFlare ? "mb-1 text-sm leading-6 text-muted-foreground" : "text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1"}>
                            {point.name}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={isFlare ? "text-lg font-semibold tabular-nums text-foreground" : "text-lg font-serif font-medium text-foreground"}>
                              {point.value.toFixed(1)}%
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                  cursor={{
                    stroke: "hsl(var(--border))",
                    strokeWidth: 1,
                    strokeDasharray: "4 4",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="hsl(var(--foreground))"
                  strokeWidth={1.5}
                  fillOpacity={1}
                  fill="url(#usageGradient)"
                  isAnimationActive={true}
                  animationDuration={1000}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

type FuwariService = {
  service: string;
  displayName: string;
  used: number;
  limit: number;
  unit: string;
  percentage: number;
  billingMetric?: string;
  error?: string;
};

function getFuwariPercentageColor(pct: number) {
  if (pct >= 90) return "text-red-600";
  if (pct >= 70) return "text-amber-600";
  return "fuwari-text-50";
}

function getFuwariBarColor(pct: number) {
  if (pct >= 90) return "bg-red-500";
  if (pct >= 70) return "bg-amber-500";
  return "bg-(--fuwari-primary)";
}

function FuwariUsageBar({
  percentage,
  className,
}: {
  percentage: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "h-1.5 w-full overflow-hidden rounded-full bg-(--fuwari-btn-regular-bg)",
        className,
      )}
    >
      <div
        className={cn(
          "h-full rounded-full transition-all duration-500",
          getFuwariBarColor(percentage),
        )}
        style={{ width: `${Math.min(percentage, 100)}%` }}
      />
    </div>
  );
}

function FuwariServiceCard({ service }: { service: FuwariService }) {
  if (service.error) {
    return (
      <div className="fuwari-card-base p-4 space-y-3" title={service.error}>
        <div className="flex items-center justify-between">
          <span className="text-sm font-bold fuwari-text-75">
            {getCloudflareServiceLabel(service.service, service.displayName)}
          </span>
          <AlertTriangle size={14} strokeWidth={1.5} className="text-red-600" />
        </div>
        <div className="text-sm font-bold text-red-600">
          {m.cloudflare_usage_fetch_failed()}
        </div>
        <p className="text-xs fuwari-text-50 leading-relaxed line-clamp-2 break-all">
          {service.error}
        </p>
      </div>
    );
  }

  const description = getCloudflareServiceDescription(service.service);

  return (
    <div className="fuwari-card-base p-4 space-y-3" title={description}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold fuwari-text-75 truncate">
          {getCloudflareServiceLabel(service.service, service.displayName)}
        </span>
        <span
          className={cn(
            "text-xs font-bold shrink-0",
            getFuwariPercentageColor(service.percentage),
          )}
        >
          {service.percentage.toFixed(1)}%
        </span>
      </div>

      {description && (
        <p className="text-xs fuwari-text-50 leading-relaxed line-clamp-2 min-h-[2em]">
          {description}
        </p>
      )}

      <FuwariUsageBar percentage={service.percentage} />

      <div className="flex items-baseline justify-between">
        <span className="text-sm font-bold fuwari-text-90">
          {formatValue(service.used, service.unit)}
        </span>
        <span className="text-xs fuwari-text-50">
          / {formatLimit(service.limit, service.unit)}
        </span>
      </div>
    </div>
  );
}

function FuwariCloudflareUsageDashboard({
  isLoading,
  services,
  isRefreshing,
  alertsCount,
  fetchedAt,
  onRefresh,
}: {
  isLoading: boolean;
  services: Array<FuwariService>;
  isRefreshing: boolean;
  alertsCount: number;
  fetchedAt?: string | number;
  onRefresh: () => void;
}) {
  if (isLoading) {
    return (
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 fuwari-onload-animation"
        style={{ animationDelay: "200ms" }}
      >
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="fuwari-card-base p-4 space-y-3"
            style={{ animationDelay: `${120 + i * 30}ms` }}
          >
            <div className="flex justify-between items-center">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-10" />
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-1.5 w-full rounded-full" />
            <div className="flex justify-between">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-3 w-12" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (services.length === 0) {
    return (
      <div className="fuwari-card-base p-8 sm:p-12 flex items-center justify-center fuwari-onload-animation">
        <div className="text-center space-y-2">
          <p className="text-sm sm:text-base font-medium fuwari-text-75">
            {m.cloudflare_usage_empty()}
          </p>
          <p className="text-xs fuwari-text-30">
            {m.cloudflare_usage_setup_hint()}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header card */}
      <div
        className="fuwari-card-base p-4 sm:p-5 md:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 fuwari-onload-animation"
        style={{ animationDelay: "200ms" }}
      >
        <div className="min-w-0">
          <h3 className="text-lg sm:text-xl font-bold fuwari-text-90">
            {m.cloudflare_usage_title()}
          </h3>
          <p className="text-xs sm:text-sm fuwari-text-50 mt-1">
            {m.cloudflare_usage_period()}
            {" · "}
            {m.cloudflare_usage_updated_at({
              time: formatCloudflareUpdatedAt(fetchedAt),
            })}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {alertsCount > 0 && (
            <div className="flex items-center gap-1.5 px-3 h-9 rounded-lg bg-amber-500/10 text-amber-600">
              <AlertTriangle size={14} strokeWidth={1.5} />
              <span className="text-xs font-bold">
                {m.cloudflare_usage_above_threshold({ count: alertsCount })}
              </span>
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="gap-2 h-9 px-4 rounded-xl! text-sm font-medium fuwari-text-75"
          >
            <RefreshCw
              size={16}
              strokeWidth={1.5}
              className={cn(isRefreshing && "animate-spin")}
            />
            {m.cloudflare_usage_refresh()}
          </Button>
        </div>
      </div>

      {/* Services grid */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 fuwari-onload-animation"
        style={{ animationDelay: "250ms" }}
      >
        {services.map((svc, i) => (
          <div
            key={svc.service}
            className="fuwari-onload-animation"
            style={{ animationDelay: `${250 + i * 40}ms` }}
          >
            <FuwariServiceCard service={svc} />
          </div>
        ))}
      </div>

      {/* Chart card */}
      <div
        className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation"
        style={{ animationDelay: "400ms" }}
      >
        <h4 className="text-sm sm:text-base font-bold fuwari-text-90 mb-4">
          {m.cloudflare_usage_comparison()}
        </h4>
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={services.map((s) => ({
                name: getCloudflareServiceLabel(s.service, s.displayName),
                value: s.percentage,
              }))}
            >
              <defs>
                <linearGradient
                  id="usageGradientFuwari"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor="var(--fuwari-primary)"
                    stopOpacity={0.15}
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--fuwari-primary)"
                    stopOpacity={0}
                  />
                </linearGradient>
              </defs>
              <XAxis dataKey="name" hide />
              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload?.length) {
                    const point = payload[0].payload;
                    return (
                      <div className="fuwari-card-base px-4 py-3 text-sm shadow-sm">
                        <div className="text-xs fuwari-text-50 mb-1">
                          {point.name}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-lg font-bold fuwari-text-90">
                            {point.value.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
                cursor={{
                  stroke: "var(--fuwari-input-border)",
                  strokeWidth: 1,
                  strokeDasharray: "4 4",
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="var(--fuwari-primary)"
                strokeWidth={1.5}
                fillOpacity={1}
                fill="url(#usageGradientFuwari)"
                isAnimationActive={true}
                animationDuration={1000}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

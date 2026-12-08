import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import type { TrafficData } from "@/features/dashboard/dashboard.schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { formatMonthDayTime } from "@/lib/utils";
import { m } from "@/paraglide/messages";

export function TrafficChart({ data }: { data: Array<TrafficData> }) {
  if (isFuwari) {
    return <FuwariTrafficChart data={data} />;
  }

  const chartColor = isFlare
    ? "hsl(var(--primary))"
    : "hsl(var(--foreground))";

  return (
    <div className={isFlare ? "h-full w-full font-sans" : "w-full h-full"}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="colorViews" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor={chartColor}
                stopOpacity={0.1}
              />
              <stop
                offset="100%"
                stopColor={chartColor}
                stopOpacity={0}
              />
            </linearGradient>
          </defs>
          <XAxis dataKey="date" hide />
          <Tooltip
            content={({ active, payload }) => {
              if (active && payload.length) {
                const point = payload[0].payload as TrafficData;
                return (
                  <div
                    className={isFlare
                      ? "rounded-xl border border-(--flare-border) bg-(--flare-surface-elevated) p-4 text-sm font-sans shadow-(--flare-shadow-float)"
                      : "bg-background border border-border/50 p-3 text-xs shadow-none"}
                  >
                    <div
                      className={isFlare
                        ? "mb-1 text-sm leading-6 text-muted-foreground"
                        : "text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1"}
                    >
                      {formatMonthDayTime(point.date)}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={isFlare
                          ? "text-xl font-semibold tabular-nums text-foreground"
                          : "text-lg font-serif font-medium text-foreground"}
                      >
                        {point.views}
                      </span>
                      <span
                        className={isFlare
                          ? "text-sm text-muted-foreground"
                          : "text-[9px] text-muted-foreground"}
                      >
                        {m.admin_overview_chart_views()}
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
            dataKey="views"
            stroke={chartColor}
            strokeWidth={1.5}
            fillOpacity={1}
            fill="url(#colorViews)"
            isAnimationActive={true}
            animationDuration={1000}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function FuwariTrafficChart({ data }: { data: Array<TrafficData> }) {
  return (
    <div
      className="fuwari-card-base h-72 w-full p-4 sm:p-5 md:p-6 fuwari-onload-animation"
      style={{ animationDelay: "350ms" }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="colorViewsFuwari" x1="0" y1="0" x2="0" y2="1">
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
          <XAxis dataKey="date" hide />
          <Tooltip
            content={({ active, payload }) => {
              if (active && payload.length) {
                const point = payload[0].payload as TrafficData;
                return (
                  <div className="fuwari-card-base px-4 py-3 text-sm shadow-sm">
                    <div className="text-xs fuwari-text-50 mb-1">
                      {formatMonthDayTime(point.date)}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-lg font-bold fuwari-text-90">
                        {point.views}
                      </span>
                      <span className="text-xs fuwari-text-50">
                        {m.admin_overview_chart_views()}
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
            dataKey="views"
            stroke="var(--fuwari-primary)"
            strokeWidth={1.5}
            fillOpacity={1}
            fill="url(#colorViewsFuwari)"
            isAnimationActive={true}
            animationDuration={1000}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

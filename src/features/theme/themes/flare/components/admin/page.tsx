import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Flare-only page rhythm. Feature components continue to own their data. */
export function FlareAdminPage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("flare-admin-page", className)}>{children}</div>;
}

export function FlareAdminHeader({
  title,
  description,
  actions,
  count,
  status,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  count?: ReactNode;
  status?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flare-admin-page-header", className)}>
      <div className="flare-admin-page-heading">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1>{title}</h1>
          {count !== undefined ? (
            <span className="flare-admin-count">{count}</span>
          ) : null}
        </div>
        {description ? <p>{description}</p> : null}
        {status ? (
          <div
            role="status"
            aria-live="polite"
            className="flare-admin-page-status"
          >
            {status}
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flare-admin-page-actions">{actions}</div>
      ) : null}
    </header>
  );
}

export function FlareAdminTools({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <div className={cn("flare-admin-tools", className)} aria-label={label}>
      {children}
    </div>
  );
}

export function FlareAdminPanel({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section className={cn("flare-admin-panel", className)} aria-label={label}>
      {children}
    </section>
  );
}

export function FlareAdminState({
  title,
  description,
  action,
  busy = false,
  error = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  busy?: boolean;
  error?: boolean;
}) {
  return (
    <div
      className="flare-admin-state"
      role={error ? "alert" : "status"}
      aria-busy={busy || undefined}
    >
      <p className="font-medium text-foreground">{title}</p>
      {description ? <p className="max-w-md text-sm">{description}</p> : null}
      {action}
    </div>
  );
}

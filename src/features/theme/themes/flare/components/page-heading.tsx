import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeading({
  title,
  description,
  actions,
  level = 1,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  level?: 1 | 2;
  className?: string;
}) {
  const Heading = level === 2 ? "h2" : "h1";
  return (
    <header className={cn("flare-page-heading", className)}>
      <div className="min-w-0 space-y-2">
        <Heading className="flare-page-title">{title}</Heading>
        {description ? (
          <p className="flare-page-description">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flare-page-actions">{actions}</div> : null}
    </header>
  );
}

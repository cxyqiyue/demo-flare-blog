import { m } from "@/paraglide/messages";
import { MomentSkeleton } from "./moment-skeleton";

export function MomentsPageSkeleton() {
  return (
    <div className="flare-moments-page flex w-full flex-col gap-4">
      <section className="flare-surface flare-collection-header space-y-3">
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-foreground">
          {m.moments_title()}
        </h1>
        <p className="max-w-2xl text-sm md:text-base text-muted-foreground leading-7">
          {m.moments_desc()}
        </p>
      </section>

      <section className="space-y-4 md:space-y-5">
        {Array.from({ length: 3 }).map((_, i) => (
          <MomentSkeleton key={i} />
        ))}
      </section>
    </div>
  );
}

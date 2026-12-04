import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import type { MomentsPageProps } from "@/features/theme/contract/pages";
import { Pagination } from "@/features/theme/themes/flare/components/pagination";
import { m } from "@/paraglide/messages";
import { PageHeading } from "../../components/page-heading";
import { MomentCard } from "./moment-card";
import { MomentComposer } from "./moment-composer";

export function MomentsPage({
  moments,
  isAdmin,
  isSuperAdmin,
  currentUserId,
  onToggleLike,
  onCreateMoment,
  onUpdateMoment,
  onDeleteMoment,
  page,
  pageSize,
  total,
  hasPrevPage,
  hasNextPage,
  onPageChange,
}: MomentsPageProps) {
  const [composerOpen, setComposerOpen] = useState(false);

  return (
    <div className="flare-enter flare-moments-page flex w-full flex-col gap-4">
      <section className="min-w-0 space-y-4 md:space-y-5">
        <div className="flare-surface flare-collection-header">
          <PageHeading
            title={m.moments_title()}
            description={m.moments_desc()}
          />
        </div>

        {isAdmin ? (
          <div className="flare-surface px-5 py-4 md:px-8">
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="flare-chip min-h-11"
              aria-expanded={composerOpen}
              aria-controls="flare-moment-composer"
            >
              {composerOpen ? (
                <ChevronUp size={14} />
              ) : (
                <ChevronDown size={14} />
              )}
              {m.moments_composer_title()}
            </button>
            {composerOpen ? (
              <div id="flare-moment-composer" className="mt-4">
                <MomentComposer onCreate={onCreateMoment} />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="min-w-0">
          <div className="space-y-4 md:space-y-5">
            {moments.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-lg text-muted-foreground/60">
                  {m.moments_empty()}
                </p>
                <p className="mt-2 text-sm text-muted-foreground/50">
                  {m.moments_empty_desc()}
                </p>
                {page > 1 ? (
                  <Pagination
                    page={page}
                    total={total}
                    pageSize={pageSize}
                    hasPrevPage={true}
                    hasNextPage={hasNextPage}
                    onPageChange={onPageChange}
                  />
                ) : null}
              </div>
            ) : (
              <>
                {moments.map((moment) => (
                  <MomentCard
                    key={moment.id}
                    moment={moment}
                    isAdmin={isAdmin}
                    isSuperAdmin={isSuperAdmin}
                    currentUserId={currentUserId}
                    onToggleLike={onToggleLike}
                    onDelete={onDeleteMoment}
                    onUpdate={onUpdateMoment}
                  />
                ))}

                <Pagination
                  page={page}
                  total={total}
                  pageSize={pageSize}
                  hasPrevPage={hasPrevPage}
                  hasNextPage={hasNextPage}
                  onPageChange={onPageChange}
                />
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

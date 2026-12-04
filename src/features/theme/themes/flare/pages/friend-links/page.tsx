import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { SiteInfoAndApplyRules } from "@/features/friend-links/components/site-info-and-apply-rules";
import type { FriendLinksPageProps } from "@/features/theme/contract/pages";
import { m } from "@/paraglide/messages";
import { PageHeading } from "../../components/page-heading";
import { FriendLinkCard } from "./friend-link-card";

export function FriendLinksPage({
  links,
  siteInfo,
  applyRules,
}: FriendLinksPageProps) {
  return (
    <div className="flare-enter flex w-full flex-col gap-4">
      <section className="flare-surface overflow-hidden">
        <div className="flare-collection-header">
          <PageHeading
            title={m.friend_links_title()}
            description={m.friend_links_desc()}
          />
        </div>

        <div className="border-t border-border/50 px-5 py-5 md:px-8 md:py-6">
          {links.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-muted-foreground">
                {m.friend_links_no_links()}
              </p>
              <p className="mt-2 text-sm text-muted-foreground/70">
                {m.friend_links_first_link()}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {links.map((link) => (
                <FriendLinkCard key={link.id} link={link} />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-8 border-t border-border/50 px-5 py-6 md:px-8 md:py-7">
          <SiteInfoAndApplyRules siteInfo={siteInfo} applyRules={applyRules} />
          <div className="flex flex-col justify-between gap-4 pt-6 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                {m.friend_links_join_title()}
              </h2>
              <p className="text-sm text-muted-foreground">
                {m.friend_links_join_desc()}
              </p>
            </div>
            <Link
              to="/submit-friend-link"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:self-center"
            >
              <span>{m.friend_links_apply()}</span>
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

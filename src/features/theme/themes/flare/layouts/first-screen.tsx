import { ArrowDown, UserRound } from "lucide-react";
import { AvatarImage } from "@/components/ui/avatar-image";
import type { SiteConfig } from "@/features/config/site-config.schema";
import { m } from "@/paraglide/messages";
import { SocialLinks } from "../components/social-links";

/** The home identity is real content; only its scenery is decorative. */
export function FirstScreen({ siteConfig }: { siteConfig: SiteConfig }) {
  const title =
    siteConfig.title || siteConfig.theme?.default?.navBarName || "Blog";
  const avatar =
    siteConfig.theme?.flare?.avatar || siteConfig.theme?.fuwari?.avatar;
  const hasSocial = siteConfig.social.some((link) => link.url.trim());

  return (
    <div className="flare-first-screen mx-auto w-full max-w-[var(--flare-page-width)] px-5 md:px-8">
      <div className="flare-first-screen-copy">
        {siteConfig.author || avatar ? (
          <div className="flare-first-screen-author">
            {avatar ? (
              <AvatarImage
                src={avatar}
                alt=""
                width={48}
                height={48}
                fallback={<UserRound size={20} aria-hidden="true" />}
                className="size-12 shrink-0 rounded-full object-cover ring-1 ring-white/30"
              />
            ) : null}
            {siteConfig.author ? <p>{siteConfig.author}</p> : null}
          </div>
        ) : null}
        <h1 id="flare-site-title">{title}</h1>
        {siteConfig.description ? (
          <p className="flare-first-screen-description">
            {siteConfig.description}
          </p>
        ) : null}
        <div className="flare-first-screen-actions">
          <a
            href="#flare-main"
            className="flare-reading-cue"
            onClick={() =>
              document
                .getElementById("flare-main")
                ?.focus({ preventScroll: true })
            }
          >
            {m.flare_home_continue()}
            <ArrowDown size={17} aria-hidden="true" />
          </a>
          {hasSocial ? (
            <nav aria-label={m.flare_home_social_links()}>
              <SocialLinks links={siteConfig.social} />
            </nav>
          ) : null}
        </div>
      </div>
    </div>
  );
}

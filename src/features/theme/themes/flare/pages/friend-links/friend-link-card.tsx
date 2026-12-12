import { useState } from "react";
import { AvatarImage } from "@/components/ui/avatar-image";
import type { PublicFriendLink } from "@/features/friend-links/friend-links.schema";

interface FriendLinkCardProps {
  link: PublicFriendLink;
}

function FriendLinkLogo({ link }: FriendLinkCardProps) {
  const sources = [
    ...new Set(
      [link.logoUrl, link.user?.image]
        .map((source) => source?.trim())
        .filter((source): source is string => Boolean(source)),
    ),
  ];
  const [sourceIndex, setSourceIndex] = useState(0);
  return (
    <AvatarImage
      src={sources[sourceIndex]}
      alt={link.siteName}
      name={link.siteName}
      className="h-full w-full object-cover"
      loading="lazy"
      onError={() => setSourceIndex((index) => index + 1)}
    />
  );
}

export function FriendLinkCard({ link }: FriendLinkCardProps) {
  // Extract domain for display
  const displayUrl = link.siteUrl
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");

  return (
    <a
      href={link.siteUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-start gap-4 p-4 flare-surface-soft hover:bg-muted/30 transition-colors"
    >
      {/* Logo */}
      <div className="shrink-0 w-11 h-11 rounded-xl bg-muted/30 border border-border/40 flex items-center justify-center overflow-hidden">
        <FriendLinkLogo
          key={JSON.stringify([link.logoUrl, link.user?.image])}
          link={link}
        />
      </div>

      <div className="flex-1 min-w-0 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium text-foreground tracking-tight truncate group-hover:text-foreground/85 transition-colors">
            {link.siteName}
          </h3>
          <span
            title={displayUrl}
            className="hidden min-w-0 max-w-[45%] truncate text-xs text-muted-foreground/50 sm:block"
          >
            {displayUrl}
          </span>
        </div>

        <div className="min-h-[2.5em]">
          {link.description ? (
            <p className="text-sm text-muted-foreground/80 leading-relaxed line-clamp-2">
              {link.description}
            </p>
          ) : null}
        </div>
      </div>
    </a>
  );
}

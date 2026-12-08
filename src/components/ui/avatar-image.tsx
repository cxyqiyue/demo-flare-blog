import { useState } from "react";
import type { ImgHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

type AvatarImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src?: string | null;
  name?: string | null;
  fallback?: ReactNode;
};

/** A new source gets a fresh load attempt, including returning to a previous URL. */
export function AvatarImage(props: AvatarImageProps) {
  return <AvatarImageContent key={props.src?.trim()} {...props} />;
}

function AvatarImageContent({
  src,
  name,
  alt = name ?? "",
  className,
  fallback,
  onError,
  referrerPolicy,
  crossOrigin,
  ...props
}: AvatarImageProps) {
  const source = src?.trim();
  const [failed, setFailed] = useState(false);
  if (!source || failed) {
    return (
      <span
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        className={cn(
          "inline-flex items-center justify-center bg-muted text-sm font-medium text-muted-foreground",
          className,
        )}
      >
        {fallback ?? ((name?.trim() || alt?.trim() || "").slice(0, 1).toLocaleUpperCase() || "?")}
      </span>
    );
  }
  // A remote host can use /images/ or /media/file/ too. Only a verified
  // same-origin URL may retain the site's Referer, regardless of its path.
  let sameOrigin = false;
  try {
    if (typeof window !== "undefined") {
      sameOrigin =
        new URL(source, window.location.href).origin === window.location.origin;
    } else {
      // During SSR there is no trusted host to compare absolute URLs against.
      sameOrigin =
        !/^[a-z][a-z\d+.-]*:/i.test(source) && !/^[\\/]{2}/.test(source);
    }
  } catch {
    // An invalid source fails into the fallback without sending a Referer.
  }
  return (
    <img
      {...props}
      src={source}
      alt={alt}
      className={className}
      decoding="async"
      crossOrigin={sameOrigin ? crossOrigin : "anonymous"}
      referrerPolicy={
        referrerPolicy ??
        (sameOrigin ? "strict-origin-when-cross-origin" : "no-referrer")
      }
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}

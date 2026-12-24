import type { ImgHTMLAttributes, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";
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
  const imageReferrerPolicy = useImageReferrerPolicy(source ?? "");
  const [failed, setFailed] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = imageRef.current;
    if (!image?.complete || image.naturalWidth > 0) return;
    // jsdom reports complete=true for images that have never been fetched.
    // Only replay a real browser's pre-hydration native failure.
    if (
      typeof navigator !== "undefined" &&
      /jsdom/i.test(navigator.userAgent)
    ) {
      return;
    }
    image.dispatchEvent(new Event("error"));
  }, [source]);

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
        {fallback ??
          ((name?.trim() || alt?.trim() || "")
            .slice(0, 1)
            .toLocaleUpperCase() ||
            "?")}
      </span>
    );
  }
  return (
    <img
      {...props}
      ref={imageRef}
      src={source}
      alt={alt}
      decoding="async"
      className={className}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
      referrerPolicy={referrerPolicy ?? imageReferrerPolicy}
      crossOrigin={crossOrigin}
    />
  );
}

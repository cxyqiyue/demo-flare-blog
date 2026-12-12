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
    // SSR images may finish before React attaches error listeners. Replay only
    // an observed native failure, so caller fallback chains still receive it.
    if (image?.complete && image.naturalWidth === 0) {
      image.dispatchEvent(new Event("error"));
    }
  }, []);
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
      className={className}
      decoding="async"
      crossOrigin={crossOrigin}
      referrerPolicy={referrerPolicy ?? imageReferrerPolicy}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}

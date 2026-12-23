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
    if (!image) return;
    if (image.naturalWidth > 0) {
      if (failed) setFailed(false);
      return;
    }
    // SSR images may finish before React attaches error listeners. Replay only
    // an observed native failure, so caller fallback chains still receive it.
    if (image.complete) {
      image.dispatchEvent(new Event("error"));
    }
  }, [source, failed]);

  const showImage = Boolean(source) && !failed;
  const fallbackContent = fallback ?? name?.charAt(0).toUpperCase() ?? "?";
  return (
    <>
      {showImage && (
        <img
          ref={imageRef}
          src={source}
          alt={alt}
          className={cn(className, "aspect-square object-cover")}
          onError={(event) => {
            onError?.(event);
            if (event.defaultPrevented) return;
            setFailed(true);
          }}
          referrerPolicy={referrerPolicy ?? imageReferrerPolicy}
          crossOrigin={crossOrigin}
          {...props}
        />
      )}
      <span
        aria-hidden={showImage}
        className={cn(
          className,
          "bg-muted items-center justify-center",
          showImage ? "hidden" : "flex",
        )}
      >
        {fallbackContent}
      </span>
    </>
  );
}

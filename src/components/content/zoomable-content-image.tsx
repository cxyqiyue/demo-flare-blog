import { ClientOnly } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ImageLightbox } from "@/components/content/image-lightbox";
import { ImageLoadFailure } from "@/components/content/image-load-failure";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

interface ZoomableContentImageProps {
  src: string;
  alt: string;
  className?: string;
  containerClassName?: string;
  zoomable?: boolean;
}

export function ZoomableContentImage(props: ZoomableContentImageProps) {
  return <ZoomableContentImageContent key={props.src} {...props} />;
}

function ZoomableContentImageContent({
  src,
  alt,
  className,
  containerClassName,
  zoomable = true,
}: ZoomableContentImageProps) {
  const imageReferrerPolicy = useImageReferrerPolicy(src);
  const [isOpen, setIsOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const image = imageRef.current;
    if (!image?.complete || image.naturalWidth > 0) return;
    // jsdom reports complete=true for images that have never been fetched.
    if (
      typeof navigator !== "undefined" &&
      /jsdom/i.test(navigator.userAgent)
    ) {
      return;
    }
    setFailed(true);
  }, [attempt]);

  function retry() {
    setFailed(false);
    setAttempt((value) => value + 1);
  }

  return (
    <div
      className={cn(
        "my-2 overflow-hidden rounded-sm border border-border/40 bg-muted/20",
        containerClassName,
      )}
    >
      {failed ? (
        <ImageLoadFailure onRetry={retry} />
      ) : zoomable ? (
        <button
          ref={triggerRef}
          type="button"
          aria-label={m.common_view_full_image({ alt })}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(true)}
          className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <img
            key={`${src}-${attempt}`}
            ref={imageRef}
            src={src}
            alt={alt}
            loading="lazy"
            referrerPolicy={imageReferrerPolicy}
            className={cn("h-auto w-full object-contain", className)}
            onError={() => setFailed(true)}
          />
        </button>
      ) : (
        <img
          key={`${src}-${attempt}`}
          ref={imageRef}
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy={imageReferrerPolicy}
          className={cn("h-auto w-full object-contain", className)}
          onError={() => setFailed(true)}
        />
      )}
      {zoomable && (
        <ClientOnly>
          <ImageLightbox
            src={src}
            alt={alt}
            isOpen={isOpen}
            onClose={() => setIsOpen(false)}
            returnFocusRef={triggerRef}
          />
        </ClientOnly>
      )}
    </div>
  );
}

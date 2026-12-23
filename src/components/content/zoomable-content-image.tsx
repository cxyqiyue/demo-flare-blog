import { ClientOnly } from "@tanstack/react-router";
import { ImageOff, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ImageLightbox } from "@/components/content/image-lightbox";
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
    if (!image) return;
    if (image.naturalWidth > 0) {
      setFailed(false);
      return;
    }
    if (image.complete) setFailed(true);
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
        <div
          role="img"
          aria-label={alt}
          className="flex min-h-40 flex-col items-center justify-center gap-3 bg-muted/30 px-6 py-8 text-center"
        >
          <ImageOff className="size-5 text-muted-foreground/60" aria-hidden />
          <p className="text-sm text-muted-foreground">
            {m.flare_image_load_failed()}
          </p>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1.5 rounded-sm border border-border/60 px-3 py-1.5 text-xs text-foreground/80 transition-colors hover:bg-muted/60"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            {m.error_retry()}
          </button>
        </div>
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
            referrerPolicy={imageReferrerPolicy}
          />
        </ClientOnly>
      )}
    </div>
  );
}

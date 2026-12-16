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
    if (image?.complete && image.naturalWidth === 0) setFailed(true);
  }, [attempt]);

  if (failed) {
    return (
      <div
        role="group"
        aria-label={alt || m.common_image_preview()}
        className={cn(
          "flex min-h-36 w-64 max-w-full flex-col items-center justify-center gap-3 rounded-lg border border-border/50 bg-muted/40 p-4 text-center text-sm text-muted-foreground",
          containerClassName,
        )}
      >
        <ImageOff size={24} aria-hidden="true" />
        <p role="status">{m.flare_image_load_failed()}</p>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          <RotateCcw size={15} aria-hidden="true" />
          {m.error_retry()}
        </button>
      </div>
    );
  }

  if (!zoomable)
    return (
      <img
        key={attempt}
        ref={imageRef}
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy={imageReferrerPolicy}
        onError={() => setFailed(true)}
        className={className}
      />
    );
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={m.common_view_full_image()}
        onClick={() => setIsOpen(true)}
        className={cn(
          "m-0 block max-w-full cursor-zoom-in border-0 bg-transparent p-0 text-left",
          containerClassName,
        )}
      >
        <img
          key={attempt}
          ref={imageRef}
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy={imageReferrerPolicy}
          draggable={false}
          onError={() => setFailed(true)}
          className={cn("max-w-full", className)}
        />
      </button>
      <ClientOnly>
        <ImageLightbox
          src={src}
          alt={alt}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          returnFocusRef={triggerRef}
        />
      </ClientOnly>
    </>
  );
}

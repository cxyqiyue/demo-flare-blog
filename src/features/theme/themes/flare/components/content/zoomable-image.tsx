import { ClientOnly } from "@tanstack/react-router";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { FlareDialog } from "@/components/ui/flare-dialog";
import { useImageReferrerPolicy } from "@/lib/image-request-policy";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

interface ZoomableImageProps
  extends Omit<
    React.ImgHTMLAttributes<HTMLImageElement>,
    "src" | "width" | "height"
  > {
  className?: string;
  showHint?: boolean;
  src?: string;
  width?: number;
  height?: number;
}

function Lightbox({
  src,
  alt,
  isOpen,
  onClose,
  referrerPolicy,
}: {
  src: string;
  alt: string;
  isOpen: boolean;
  onClose: () => void;
  referrerPolicy: React.ImgHTMLAttributes<HTMLImageElement>["referrerPolicy"];
}) {
  return (
    <FlareDialog
      open={isOpen}
      onClose={onClose}
      title={m.common_image_preview()}
      description={alt || m.common_untitled()}
      className="h-dvh max-h-dvh max-w-none rounded-none border-0 bg-transparent text-white shadow-none"
      classNames={{
        overlay: "z-200 bg-black/90 p-0 backdrop-blur-xl sm:p-0",
        header: "items-start border-0 p-6 sm:p-8",
        title:
          "text-xs font-mono font-medium leading-normal tracking-widest uppercase",
        description:
          "text-[10px] font-mono leading-normal text-white/70 tracking-wider",
        closeButton:
          "size-12 rounded-full border-2 border-white bg-white text-black shadow-[0_4px_24px_rgba(0,0,0,0.65)] ring-4 ring-black/40 transition-transform hover:scale-105 hover:bg-zinc-100 hover:text-black focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/70",
        content: "flex-1 overflow-hidden p-0 pb-0 sm:p-0",
      }}
    >
      <div
        className="flex h-full min-h-0 w-full items-center justify-center p-6 pt-0 md:p-12 md:pt-0"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <img
          referrerPolicy={referrerPolicy}
          src={src}
          alt={alt}
          loading="eager"
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          className="block max-h-full max-w-full object-contain shadow-none"
        />
      </div>
    </FlareDialog>
  );
}

export default function ZoomableImage(props: ZoomableImageProps) {
  if (!props.src) return null;
  return <SourceImage key={props.src} {...props} src={props.src} />;
}

function SourceImage({
  className = "",
  alt = "",
  src,
  showHint = false,
  width,
  height,
  onLoad,
  onError,
  referrerPolicy,
  ...props
}: ZoomableImageProps & { src: string }) {
  const defaultReferrerPolicy = useImageReferrerPolicy(src);
  const imageReferrerPolicy = referrerPolicy ?? defaultReferrerPolicy;
  const [isOpen, setIsOpen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const imgRef = useRef<HTMLImageElement>(null);
  const imageWidth =
    width && Number.isFinite(width) && width > 0 ? width : undefined;
  const imageHeight =
    height && Number.isFinite(height) && height > 0 ? height : undefined;
  const isPortrait = Boolean(
    imageWidth && imageHeight && imageHeight > imageWidth,
  );
  const imageStyle = {
    aspectRatio:
      imageWidth && imageHeight ? `${imageWidth} / ${imageHeight}` : undefined,
    maxWidth:
      isPortrait && imageWidth && imageHeight
        ? `${(imageWidth / imageHeight) * 70}vh`
        : undefined,
  };

  // Handle cached/decoded images that finished before hydration, including failed loads.
  useEffect(() => {
    const image = imgRef.current;
    if (!image) return;
    if (image.naturalWidth > 0) {
      setIsLoaded(true);
      setHasError(false);
      return;
    }
    if (image.complete) {
      setIsLoaded(true);
      setHasError(true);
    }
  }, [attempt]);

  if (hasError) {
    return (
      <div
        role="group"
        aria-label={
          alt
            ? `${alt}: ${m.flare_image_load_failed()}`
            : m.flare_image_load_failed()
        }
        className="mx-auto flex min-h-32 w-full flex-col items-center justify-center gap-3 rounded-sm bg-muted/30 p-6 text-center text-sm text-muted-foreground"
        style={imageStyle}
      >
        <span role="status">{m.flare_image_load_failed()}</span>
        <button
          type="button"
          className="min-h-11 rounded-md border border-border px-4 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={() => {
            setHasError(false);
            setIsLoaded(false);
            setAttempt((value) => value + 1);
          }}
        >
          {m.error_retry()}
        </button>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        aria-label={
          alt
            ? m.common_view_full_image() + ": " + alt
            : m.common_view_full_image()
        }
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={cn(
          "relative group cursor-zoom-in block overflow-hidden border-0 bg-muted/20 p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          isPortrait
            ? "mx-auto flex items-center justify-center w-full max-h-[70vh]"
            : "w-full max-h-[80vh]",
          !isLoaded && "animate-pulse",
        )}
        style={imageStyle}
        onClick={() => setIsOpen(true)}
      >
        <img
          {...props}
          key={attempt}
          ref={imgRef}
          referrerPolicy={imageReferrerPolicy}
          src={src}
          alt={alt}
          width={imageWidth}
          height={imageHeight}
          loading="lazy"
          decoding="async"
          onLoad={(event) => {
            setIsLoaded(true);
            onLoad?.(event);
          }}
          onError={(event) => {
            setIsLoaded(true);
            setHasError(true);
            setIsOpen(false);
            onError?.(event);
          }}
          className={cn(
            className,
            "transition-all duration-500",
            isPortrait && "h-auto w-auto max-h-[70vh] max-w-full mx-auto block",
            isLoaded ? "opacity-100" : "opacity-0",
          )}
        />

        {showHint && (
          <span
            aria-hidden="true"
            className="absolute inset-0 bg-black/0 group-hover:bg-black/2 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 pointer-events-none"
          >
            <span className="bg-background/80 backdrop-blur-sm px-3 py-1.5 rounded-full border border-border/20 transform scale-95 group-hover:scale-100 transition-all duration-500">
              <span className="text-[10px] font-mono uppercase tracking-widest text-foreground/70">
                {m.common_view_full_image()}
              </span>
            </span>
          </span>
        )}
      </button>

      <ClientOnly>
        <Lightbox
          referrerPolicy={imageReferrerPolicy}
          src={src}
          alt={alt}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
        />
      </ClientOnly>
    </>
  );
}

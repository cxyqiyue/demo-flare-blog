import { ClientOnly } from "@tanstack/react-router";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { FlareDialog } from "@/components/ui/flare-dialog";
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
}: {
  src: string;
  alt: string;
  isOpen: boolean;
  onClose: () => void;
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
        title: "text-xs font-mono font-medium leading-normal tracking-widest uppercase",
        description: "text-[10px] font-mono leading-normal text-white/70 tracking-wider",
        closeButton: "size-12 rounded-full border-2 border-white bg-white text-black shadow-[0_4px_24px_rgba(0,0,0,0.65)] ring-4 ring-black/40 transition-transform hover:scale-105 hover:bg-zinc-100 hover:text-black focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/70",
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

export default function ZoomableImage({
  className = "",
  alt = "",
  src,
  showHint = false,
  width,
  height,
  onLoad,
  onError,
  ...props
}: ZoomableImageProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  // Handle images already loaded before SSR hydration.
  useEffect(() => {
    if (imgRef.current?.complete) setIsLoaded(true);
  }, []);

  const isPortrait = !!(width && height && height > width);

  if (!src) return null;

  return (
    <>
      <button
        type="button"
        aria-label={alt ? m.common_view_full_image() + ": " + alt : m.common_view_full_image()}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={cn(
          "relative group cursor-zoom-in block overflow-hidden border-0 bg-muted/20 p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          isPortrait
            ? "flex items-center justify-center w-full max-h-[70vh]"
            : "w-full max-h-[80vh]",
          !isLoaded && "animate-pulse",
        )}
        style={{
          aspectRatio:
            !isPortrait && width && height ? width + " / " + height : "auto",
        }}
        onClick={() => setIsOpen(true)}
      >
        <img
          {...props}
          ref={imgRef}
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={(event) => {
            setIsLoaded(true);
            onLoad?.(event);
          }}
          onError={(event) => {
            setIsLoaded(true);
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
          <span aria-hidden="true" className="absolute inset-0 bg-black/0 group-hover:bg-black/2 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 pointer-events-none">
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
          src={src}
          alt={alt}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
        />
      </ClientOnly>
    </>
  );
}

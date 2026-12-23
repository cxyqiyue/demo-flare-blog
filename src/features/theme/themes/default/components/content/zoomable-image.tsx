import { ClientOnly } from "@tanstack/react-router";
import { X } from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImageLoadFailure } from "@/components/content/image-load-failure";
import { useDialogLifecycle } from "@/hooks/use-dialog-lifecycle";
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
  triggerRef,
  referrerPolicy,
}: {
  src: string;
  alt: string;
  isOpen: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  referrerPolicy: React.ImgHTMLAttributes<HTMLImageElement>["referrerPolicy"];
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useDialogLifecycle(
    isOpen && Boolean(src),
    panelRef,
    onClose,
    closeButtonRef,
    triggerRef,
  );

  if (!isOpen || !src) return null;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={alt || m.common_image_preview()}
      tabIndex={-1}
      className="fixed inset-0 z-200 flex items-center justify-center transition-all duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] opacity-100"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/90 backdrop-blur-xl"
        onClick={onClose}
      />

      {/* Controls */}
      <div
        className={`absolute top-0 left-0 right-0 p-8 flex justify-between items-start z-210 transition-all duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] ${
          isOpen ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-4"
        }`}
      >
        <div className="flex flex-col gap-1">
          <span className="text-xs font-mono font-medium text-white tracking-widest uppercase">
            {m.common_image_preview()}
          </span>
          <span className="text-[10px] font-mono text-white/70 tracking-wider">
            {alt || m.common_untitled()}
          </span>
        </div>

        <div className="flex items-center">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={m.common_close()}
            title={m.common_close()}
            className="inline-flex size-12 items-center justify-center rounded-full border-2 border-white bg-white text-black shadow-[0_4px_24px_rgba(0,0,0,0.65)] ring-4 ring-black/40 transition-transform hover:scale-105 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/70"
          >
            <X size={24} strokeWidth={2.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Image */}
      <div
        className={`relative z-205 p-6 md:p-12 w-full h-full flex items-center justify-center transition-all duration-700 delay-100 ease-[cubic-bezier(0.23,1,0.32,1)] ${
          isOpen ? "scale-100 opacity-100" : "scale-[0.98] opacity-0"
        }`}
      >
        <img
          referrerPolicy={referrerPolicy}
          src={src}
          alt={alt}
          loading="eager"
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          className="max-w-full max-h-full object-contain shadow-none"
        />
      </div>
    </div>,
    document.body,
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
  referrerPolicy,
  onLoad,
  onError,
  ...props
}: ZoomableImageProps & { src: string }) {
  const defaultReferrerPolicy = useImageReferrerPolicy(src ?? "");
  const imageReferrerPolicy = referrerPolicy ?? defaultReferrerPolicy;
  const [isOpen, setIsOpen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const imgRef = useRef<HTMLImageElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Handle cached/decoded images that finished before hydration, including failed loads.
  useEffect(() => {
    const image = imgRef.current;
    if (!image) return;
    if (image.naturalWidth > 0) {
      setIsLoaded(true);
      setFailed(false);
      return;
    }
    if (image.complete) {
      setIsLoaded(true);
      setFailed(true);
    }
  }, [attempt]);

  const isPortrait = !!(width && height && height > width);

  if (failed)
    return (
      <ImageLoadFailure
        onRetry={() => {
          setFailed(false);
          setIsLoaded(false);
          setAttempt((value) => value + 1);
        }}
      />
    );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={
          alt
            ? m.common_view_full_image() + ": " + alt
            : m.common_view_full_image()
        }
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={cn(
          "relative group cursor-zoom-in block overflow-hidden border-0 bg-muted/20 p-0 text-left",
          isPortrait
            ? "flex items-center justify-center w-full max-h-[70vh]"
            : "w-full max-h-[80vh]",
          !isLoaded && "animate-pulse",
        )}
        style={{
          aspectRatio:
            !isPortrait && width && height ? `${width} / ${height}` : "auto",
        }}
        onClick={() => setIsOpen(true)}
      >
        <img
          key={attempt}
          ref={imgRef}
          referrerPolicy={imageReferrerPolicy}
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
            setFailed(true);
            setIsOpen(false);
            onError?.(event);
          }}
          className={cn(
            className,
            "transition-all duration-500",
            isPortrait && "h-auto w-auto max-h-[70vh] max-w-full mx-auto block",
            isLoaded ? "opacity-100" : "opacity-0",
          )}
          {...props}
        />

        {/* Hover Hint Overlay - Minimalist */}
        {showHint && (
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/2 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 pointer-events-none">
            <div className="bg-background/80 backdrop-blur-sm px-3 py-1.5 rounded-full border border-border/20 transform scale-95 group-hover:scale-100 transition-all duration-500">
              <span className="text-[10px] font-mono uppercase tracking-widest text-foreground/70">
                {m.common_view_full_image()}
              </span>
            </div>
          </div>
        )}
      </button>

      {/* Lightbox Portal - Client Only */}
      <ClientOnly>
        <Lightbox
          referrerPolicy={imageReferrerPolicy}
          src={src}
          alt={alt}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          triggerRef={triggerRef}
        />
      </ClientOnly>
    </>
  );
}

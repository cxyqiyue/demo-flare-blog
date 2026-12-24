import { ClientOnly } from "@tanstack/react-router";
import { X } from "lucide-react";
import type React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  src?: string;
  alt?: string;
  width?: number;
  height?: number;
}

function Lightbox({
  src,
  alt,
  isOpen,
  onClose,
  thumbRect,
  triggerRef,
  referrerPolicy,
}: {
  src: string;
  alt: string;
  isOpen: boolean;
  onClose: () => void;
  thumbRect: DOMRect | null;
  triggerRef: React.RefObject<HTMLElement | null>;
  referrerPolicy: React.ImgHTMLAttributes<HTMLImageElement>["referrerPolicy"];
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [isRendered, setIsRendered] = useState(false);
  const [isOpening, setIsOpening] = useState(false);

  useDialogLifecycle(
    isOpen && isRendered && Boolean(src),
    panelRef,
    onClose,
    closeButtonRef,
    triggerRef,
  );

  // Keep the exit animation visual-only; focus and background locks follow isOpen.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let firstFrame: number | undefined;
    let secondFrame: number | undefined;

    if (isOpen) {
      setIsRendered(true);
      setIsClosing(false);
      setIsOpening(true);

      // Trigger opening transition in next frame
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          setIsOpening(false);
        });
      });
    } else if (isRendered) {
      // Trigger exit animation
      setIsClosing(true);

      // Wait for animation to finish before unmounting
      timer = setTimeout(() => {
        setIsRendered(false);
        setIsClosing(false);
      }, 500); // Wait for the 500ms transition
    }

    return () => {
      if (timer) clearTimeout(timer);
      if (firstFrame !== undefined) cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame);
    };
  }, [isOpen, isRendered]);

  // FLIP animations (both enter and exit)
  useLayoutEffect(() => {
    if (isRendered && thumbRect && imgRef.current) {
      const img = imgRef.current;
      const finalRect = img.getBoundingClientRect();

      if (!finalRect.width || !finalRect.height) return;
      const scaleX = thumbRect.width / finalRect.width;
      const scaleY = thumbRect.height / finalRect.height;
      const translateX =
        thumbRect.left +
        thumbRect.width / 2 -
        (finalRect.left + finalRect.width / 2);
      const translateY =
        thumbRect.top +
        thumbRect.height / 2 -
        (finalRect.top + finalRect.height / 2);

      if (!isClosing) {
        // Enter animation
        img.style.transition = "none";
        img.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;

        img.offsetHeight; // Force reflow

        img.style.transition =
          "transform 0.5s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.5s ease";
        img.style.transform = "translate(0, 0) scale(1)";
      } else {
        // Exit animation
        img.style.transition =
          "transform 0.5s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.5s ease";
        img.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
      }
    }
  }, [isRendered, isClosing, thumbRect]);

  if (!isRendered || !src) return null;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal={isOpen || undefined}
      aria-label={alt || m.common_image_preview()}
      aria-hidden={!isOpen || undefined}
      inert={!isOpen}
      tabIndex={-1}
      className={cn(
        "fixed inset-0 z-200 flex items-center justify-center transition-opacity duration-500 ease-out",
        isOpen ? "pointer-events-auto" : "pointer-events-none",
        isOpening || isClosing ? "opacity-0" : "opacity-100",
      )}
    >
      {/* Dark Backdrop */}
      <div
        className="absolute inset-0 bg-black/90 cursor-zoom-out"
        onClick={onClose}
      />

      {/* Controls */}
      <div
        className={cn(
          "absolute top-4 right-4 flex gap-2 z-210 p-4 transition-opacity duration-300",
          isOpening || isClosing ? "opacity-0" : "opacity-100",
        )}
      >
        {/* Close Button */}
        <button
          ref={closeButtonRef}
          tabIndex={isOpen ? 0 : -1}
          type="button"
          onClick={onClose}
          aria-label={m.common_close()}
          title={m.common_close()}
          className="inline-flex size-12 items-center justify-center rounded-full border-2 border-white bg-white text-black shadow-[0_4px_24px_rgba(0,0,0,0.65)] ring-4 ring-black/40 transition-transform hover:scale-105 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/70"
        >
          <X size={24} strokeWidth={2.75} aria-hidden="true" />
        </button>
      </div>

      {/* Image Container */}
      <div
        className="relative z-205 flex items-center justify-center max-w-[90vw] max-h-[90vh] cursor-zoom-out"
        onClick={onClose}
      >
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          className="block max-w-full max-h-full object-contain"
          referrerPolicy={referrerPolicy}
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          style={{ transformOrigin: "center center" }}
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
  src,
  alt = "",
  width,
  height,
  className,
  referrerPolicy,
  onLoad,
  onError,
  ...props
}: ZoomableImageProps & { src: string }) {
  const defaultReferrerPolicy = useImageReferrerPolicy(src ?? "");
  const imageReferrerPolicy = referrerPolicy ?? defaultReferrerPolicy;
  const [isOpen, setIsOpen] = useState(false);
  const [thumbRect, setThumbRect] = useState<DOMRect | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const image = imgRef.current;
    if (!image) return;
    if (image.naturalWidth > 0) {
      setFailed(false);
      return;
    }
    if (image.complete) setFailed(true);
  }, [attempt]);

  const isPortrait = !!(width && height && height > width);

  if (failed)
    return (
      <ImageLoadFailure
        onRetry={() => {
          setFailed(false);
          setAttempt((value) => value + 1);
        }}
      />
    );

  const handleOpen = () => {
    if (imgRef.current) {
      setThumbRect(imgRef.current.getBoundingClientRect());
    }
    setIsOpen(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={
          alt
            ? `${m.common_view_full_image()}: ${alt}`
            : m.common_view_full_image()
        }
        className={`block border-0 bg-transparent text-left cursor-zoom-in group select-none overflow-hidden m-0 p-0 rounded-xl ${
          isPortrait
            ? "flex items-center justify-center w-full max-h-[70vh]"
            : "w-full h-auto"
        }`}
        onClick={handleOpen}
      >
        <img
          key={attempt}
          ref={imgRef}
          src={src}
          alt={alt}
          width={width}
          height={height}
          referrerPolicy={imageReferrerPolicy}
          loading="lazy"
          draggable={false}
          onLoad={onLoad}
          onError={(event) => {
            setFailed(true);
            setIsOpen(false);
            onError?.(event);
          }}
          className={cn(
            className,
            "transition-all duration-500 will-change-transform m-0 p-0",
            isPortrait
              ? "h-auto w-auto max-h-[70vh] max-w-full mx-auto block"
              : "w-full h-auto block max-h-[80vh] object-contain",
          )}
          {...props}
        />
      </button>

      <ClientOnly>
        <Lightbox
          referrerPolicy={imageReferrerPolicy}
          src={src}
          alt={alt}
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          thumbRect={thumbRect}
          triggerRef={triggerRef}
        />
      </ClientOnly>
    </>
  );
}

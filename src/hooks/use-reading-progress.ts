import { type RefObject, useEffect, useState } from "react";

/** Measure the body alone, ending when its bottom reaches the viewport bottom. */
export function calculateReadingProgress(
  top: number,
  height: number,
  viewportHeight: number,
): number {
  if (
    !Number.isFinite(top) ||
    !Number.isFinite(height) ||
    !Number.isFinite(viewportHeight) ||
    height <= 0 ||
    viewportHeight <= 0
  ) {
    return 0;
  }
  if (height <= viewportHeight) return top + height <= viewportHeight ? 1 : 0;
  return Math.max(0, Math.min(1, -top / (height - viewportHeight)));
}

export function useReadingProgress(
  bodyRef: RefObject<HTMLElement | null>,
  enabled = true,
): number | null {
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!enabled || !body) {
      setProgress(null);
      return;
    }

    let disposed = false;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      if (disposed) return;
      const { top, height } = body.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      setProgress(
        height > 0 &&
          viewportHeight > 0 &&
          Number.isFinite(top) &&
          Number.isFinite(height) &&
          Number.isFinite(viewportHeight)
          ? calculateReadingProgress(top, height, viewportHeight)
          : null,
      );
    };
    const scheduleMeasure = () => {
      if (!disposed && frame === null) {
        frame = window.requestAnimationFrame(measure);
      }
    };

    window.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("pageshow", scheduleMeasure);
    body.addEventListener("load", scheduleMeasure, true);
    // Entry animations can temporarily translate the body without resizing it.
    document.addEventListener("animationend", scheduleMeasure, true);

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(scheduleMeasure);
    observer?.observe(body);
    // Header/summary layout shifts can move the body without changing its size.
    observer?.observe(document.body);

    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", scheduleMeasure);
    fonts?.addEventListener("loadingerror", scheduleMeasure);
    void fonts?.ready.then(scheduleMeasure, () => undefined);
    scheduleMeasure();

    return () => {
      disposed = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("pageshow", scheduleMeasure);
      body.removeEventListener("load", scheduleMeasure, true);
      document.removeEventListener("animationend", scheduleMeasure, true);
      observer?.disconnect();
      fonts?.removeEventListener("loadingdone", scheduleMeasure);
      fonts?.removeEventListener("loadingerror", scheduleMeasure);
    };
  }, [bodyRef, enabled]);

  return enabled ? progress : null;
}

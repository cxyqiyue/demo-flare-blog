import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { useReadingProgress } from "@/hooks/use-reading-progress";
import { m } from "@/paraglide/messages";

interface ReadingProgressProps {
  bodyRef: RefObject<HTMLElement | null>;
  enabled: boolean;
}

export function ReadingProgress({ bodyRef, enabled }: ReadingProgressProps) {
  const progress = useReadingProgress(bodyRef, enabled);
  if (progress === null) return null;

  // A portal keeps fixed positioning independent of theme entry animations.
  return createPortal(
    <div
      data-reading-progress
      role="progressbar"
      aria-label={m.post_reading_progress()}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 print:hidden"
    >
      <div
        className="h-full w-full origin-left bg-primary"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>,
    document.body,
  );
}

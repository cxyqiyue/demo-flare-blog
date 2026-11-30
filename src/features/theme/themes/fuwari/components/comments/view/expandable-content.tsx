import type { JSONContent } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { renderCommentReact } from "./comment-render";

interface ExpandableContentProps {
  content: JSONContent | null;
  className?: string;
  maxLines?: number;
}

export function ExpandableContent({
  content,
  className,
  maxLines = 6,
}: ExpandableContentProps) {
  const [expanded, setExpanded] = useState(false);
  const [showButton, setShowButton] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    let active = true;
    const measure = () => {
      if (!active) return;
      // Measure the collapsed layout even while the reader has expanded it.
      const previousClamp = node.style.webkitLineClamp;
      const previousOverflow = node.style.overflow;
      node.style.webkitLineClamp = String(maxLines);
      node.style.overflow = "hidden";
      const overflowing = node.scrollHeight > node.clientHeight;
      node.style.webkitLineClamp = previousClamp;
      node.style.overflow = previousOverflow;
      setShowButton(overflowing);
      if (!overflowing) setExpanded(false);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(node);
    if (node.parentElement) observer?.observe(node.parentElement);
    const mutations = new MutationObserver(measure);
    mutations.observe(node, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    node.addEventListener("load", measure, true);
    window.addEventListener("resize", measure);
    document.fonts?.addEventListener("loadingdone", measure);
    void document.fonts?.ready.then(measure);
    return () => {
      active = false;
      observer?.disconnect();
      mutations.disconnect();
      node.removeEventListener("load", measure, true);
      window.removeEventListener("resize", measure);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [content, maxLines, expanded]);

  return (
    <div className={cn("relative", className)}>
      <div
        ref={contentRef}
        className={cn(
          "max-w-none text-sm transition-all duration-300 prose dark:prose-invert prose-sm fuwari-custom-md",
          !expanded && "overflow-hidden",
        )}
        style={{
          display: "-webkit-box",
          WebkitBoxOrient: "vertical",
          WebkitLineClamp: expanded ? "unset" : maxLines,
        }}
      >
        {renderCommentReact(content)}
      </div>

      {showButton && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-1.5 text-xs text-(--fuwari-primary) hover:text-(--fuwari-primary-hover) font-medium transition-colors"
        >
          {expanded ? m.common_collapse() : m.common_expand_all()}
        </button>
      )}
    </div>
  );
}

import type { JSONContent } from "@tiptap/react";
import type { NodeProps } from "@tiptap/static-renderer";
import { renderToReactElement } from "@tiptap/static-renderer/pm/react";
import type { ReactNode } from "react";
import { ZoomableContentImage } from "@/components/content/zoomable-content-image";
import { getStaticRenderExtensions } from "@/features/posts/editor/static-extensions";
import { sanitizeMomentContent } from "../utils/moment-content";

/** Use each theme's presentation without inheriting trusted Post HTML or Comment restrictions. */
export function renderMomentReact(
  content: JSONContent | null,
  nodeMapping: Record<string, (props: NodeProps) => ReactNode>,
) {
  const safe = sanitizeMomentContent(content);
  if (!safe?.content?.length) return null;
  return renderToReactElement({
    extensions: getStaticRenderExtensions(),
    content: safe,
    options: {
      nodeMapping: {
        ...nodeMapping,
        image: ({ node }) => (
          <ZoomableContentImage
            src={String(node.attrs.src)}
            alt={String(node.attrs.alt || "moment image")}
            className="mx-auto my-2 block h-auto max-h-[32rem] max-w-full rounded-sm border border-border/40"
            containerClassName="mx-auto w-fit"
          />
        ),
      },
    },
  });
}

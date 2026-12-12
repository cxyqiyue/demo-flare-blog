import { mergeAttributes } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { getImageReferrerPolicy } from "@/lib/image-request-policy";

import { ImageBlock } from "./block";

export const ImageExtension = Image.extend({
  addAttributes() {
    return {
      src: {
        default: null,
      },
      alt: {
        default: null,
      },
      title: {
        default: null,
      },
      width: {
        default: "100%",
      },
      height: {
        default: null,
      },
      align: {
        default: "center",
      },
      caption: {
        default: "",
      },
      aspectRatio: {
        default: null,
      },
    };
  },

  renderHTML({ HTMLAttributes }) {
    const { src, ...attributes } = mergeAttributes(
      this.options.HTMLAttributes,
      HTMLAttributes,
    );
    // EditorView creates this image before the React node view is available.
    // ProseMirror sets attributes in order; policy must precede src even off-DOM.
    return [
      "img",
      {
        ...attributes,
        referrerpolicy: getImageReferrerPolicy(
          String(src ?? ""),
          typeof window === "undefined" ? undefined : window.location.origin,
        ),
        src,
      },
    ];
  },

  addNodeView: () => {
    return ReactNodeViewRenderer(ImageBlock);
  },
});

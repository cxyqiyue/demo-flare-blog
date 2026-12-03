import type { JSONContent } from "@tiptap/react";

const SIMPLE_MARKS = new Set(["bold", "italic", "strike", "underline", "code"]);
const BLOCK_TYPES = new Set(["paragraph", "horizontalRule"]);
const MAX_DEPTH = 64;
const MAX_NODES = 10_000;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Only ordinary web URLs and explicit local paths may leave a comment. */
function safeUrl(value: unknown, image = false): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters that can disguise an executable URL scheme.
  if (!url || /[\u0000-\u0020\u007f\\]/.test(url)) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (!image && url.startsWith("#")) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return url;
    if (!image && parsed.protocol === "mailto:") return url;
  } catch {
    // Relative URLs without an explicit root are deliberately not supported.
  }
  return null;
}

function safeMarks(value: unknown): NonNullable<JSONContent["marks"]> {
  if (!Array.isArray(value)) return [];
  const marks: NonNullable<JSONContent["marks"]> = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const mark = record(candidate);
    if (!mark || typeof mark.type !== "string" || seen.has(mark.type)) continue;
    if (SIMPLE_MARKS.has(mark.type)) {
      marks.push({ type: mark.type });
      seen.add(mark.type);
    } else if (mark.type === "link") {
      const attrs = record(mark.attrs);
      const href = safeUrl(attrs?.href);
      if (!href) continue;
      marks.push({
        type: "link",
        attrs: {
          href,
          target: "_blank",
          rel: "noopener noreferrer nofollow ugc",
          ...(typeof attrs?.title === "string" ? { title: attrs.title } : {}),
        },
      });
      seen.add(mark.type);
    }
  }
  return marks;
}

function asBlocks(nodes: JSONContent[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  let inline: JSONContent[] = [];
  const flush = () => {
    if (inline.length) blocks.push({ type: "paragraph", content: inline });
    inline = [];
  };
  for (const node of nodes) {
    if (BLOCK_TYPES.has(node.type ?? "")) {
      flush();
      blocks.push(node);
    } else {
      inline.push(node);
    }
  }
  flush();
  return blocks;
}

function asInline(nodes: JSONContent[]): JSONContent[] {
  const inline: JSONContent[] = [];
  for (const node of nodes) {
    if (node.type === "paragraph") {
      if (inline.length) inline.push({ type: "hardBreak" });
      inline.push(...(node.content ?? []));
    } else if (node.type === "horizontalRule") {
      inline.push({ type: "hardBreak" });
    } else {
      inline.push(node);
    }
  }
  return inline;
}

/**
 * The untrusted Comment format, shared by persistence and legacy renderers.
 * Never reuse the trusted Post HTML/highlight attributes for Comments. Unsupported
 * structure is flattened; raw HTML is preserved only as React-escaped text.
 */
export function sanitizeCommentContent(content: unknown): JSONContent | null {
  const root = record(content);
  if (!root || typeof root.type !== "string") return null;
  let visited = 0;
  const ancestors = new Set<object>();
  const walk = (value: unknown, depth: number): JSONContent[] => {
    const node = record(value);
    if (
      !node ||
      depth > MAX_DEPTH ||
      ++visited > MAX_NODES ||
      ancestors.has(node)
    ) {
      return [];
    }
    ancestors.add(node);
    try {
      if (node.type === "text") {
        if (typeof node.text !== "string" || !node.text) return [];
        const marks = safeMarks(node.marks);
        return [
          { type: "text", text: node.text, ...(marks.length ? { marks } : {}) },
        ];
      }
      if (node.type === "htmlBlock") {
        const html = record(node.attrs)?.html;
        return typeof html === "string" && html
          ? [{ type: "paragraph", content: [{ type: "text", text: html }] }]
          : [];
      }
      if (node.type === "image") {
        const attrs = record(node.attrs);
        const src = safeUrl(attrs?.src, true);
        if (!src) return [];
        return [
          {
            type: "image",
            attrs: {
              src,
              ...(typeof attrs?.alt === "string" ? { alt: attrs.alt } : {}),
              ...(typeof attrs?.title === "string"
                ? { title: attrs.title }
                : {}),
            },
          },
        ];
      }
      if (node.type === "hardBreak" || node.type === "horizontalRule") {
        return [{ type: node.type }];
      }
      const children = Array.isArray(node.content)
        ? node.content.flatMap((child) => walk(child, depth + 1))
        : [];
      if (node.type === "paragraph") {
        return [{ type: "paragraph", content: asInline(children) }];
      }
      if (node.type === "codeBlock") {
        const text = asInline(children)
          .map((child) => child.text ?? "\n")
          .join("");
        return [
          {
            type: "paragraph",
            content: text
              ? [{ type: "text", text, marks: [{ type: "code" }] }]
              : [],
          },
        ];
      }
      return children;
    } finally {
      ancestors.delete(node);
    }
  };
  return { type: "doc", content: asBlocks(walk(root, 0)) };
}

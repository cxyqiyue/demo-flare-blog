import type { JSONContent } from "@tiptap/react";

const MAX_DEPTH = 64;
const MAX_NODES = 10_000;
const SIMPLE_MARKS = new Set([
  "bold",
  "italic",
  "strike",
  "underline",
  "code",
  "highlight",
  "subscript",
  "superscript",
]);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Moment content has a richer schema than Comments, but no trusted HTML attributes. */
function safeUrl(value: unknown, image = false): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject disguised executable URL schemes.
  if (!url || /[\u0000-\u0020\u007f\\]/.test(url)) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (!image && url.startsWith("#")) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return url;
    if (!image && parsed.protocol === "mailto:") return url;
  } catch {
    // Relative paths must explicitly start at the site root.
  }
  return null;
}

function positiveInteger(value: unknown, max = 10_000): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= max
    ? value
    : undefined;
}

function marksOf(value: unknown): NonNullable<JSONContent["marks"]> {
  if (!Array.isArray(value)) return [];
  const marks: NonNullable<JSONContent["marks"]> = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const mark = record(candidate);
    if (!mark || typeof mark.type !== "string" || seen.has(mark.type)) continue;
    if (SIMPLE_MARKS.has(mark.type)) marks.push({ type: mark.type });
    else if (mark.type === "link") {
      const href = safeUrl(record(mark.attrs)?.href);
      if (!href) continue;
      marks.push({
        type: "link",
        attrs: { href, target: "_blank", rel: "noopener noreferrer" },
      });
    } else continue;
    seen.add(mark.type);
  }
  return marks;
}

function inline(nodes: JSONContent[]): JSONContent[] {
  return nodes.flatMap((node): JSONContent[] => {
    if (
      node.type === "text" ||
      node.type === "hardBreak" ||
      node.type === "inlineMath"
    )
      return [node];
    return inline(node.content ?? []);
  });
}

function blocks(nodes: JSONContent[]): JSONContent[] {
  const result: JSONContent[] = [];
  let pending: JSONContent[] = [];
  const flush = () => {
    if (pending.length) result.push({ type: "paragraph", content: pending });
    pending = [];
  };
  for (const node of nodes) {
    if (
      node.type === "text" ||
      node.type === "hardBreak" ||
      node.type === "inlineMath"
    )
      pending.push(node);
    else {
      flush();
      if (node.type === "doc") result.push(...blocks(node.content ?? []));
      else result.push(node);
    }
  }
  flush();
  return result;
}

/** Preserve authored Moment structure while rebuilding every node/mark from allowlisted data. */
export function sanitizeMomentContent(content: unknown): JSONContent | null {
  const ancestors = new Set<object>();
  let visited = 0;
  const walk = (value: unknown, depth: number): JSONContent[] => {
    const node = record(value);
    if (
      !node ||
      depth > MAX_DEPTH ||
      ++visited > MAX_NODES ||
      ancestors.has(node)
    )
      return [];
    ancestors.add(node);
    try {
      const attrs = record(node.attrs);
      if (node.type === "text") {
        if (typeof node.text !== "string" || !node.text) return [];
        const marks = marksOf(node.marks);
        return [
          { type: "text", text: node.text, ...(marks.length ? { marks } : {}) },
        ];
      }
      if (node.type === "htmlBlock") {
        return typeof attrs?.html === "string" && attrs.html
          ? [
              {
                type: "paragraph",
                content: [{ type: "text", text: attrs.html }],
              },
            ]
          : [];
      }
      if (node.type === "inlineMath" || node.type === "blockMath") {
        return typeof attrs?.latex === "string"
          ? [{ type: node.type, attrs: { latex: attrs.latex } }]
          : [];
      }
      if (node.type === "image") {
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
              ...(positiveInteger(attrs?.width) ? { width: attrs?.width } : {}),
              ...(positiveInteger(attrs?.height)
                ? { height: attrs?.height }
                : {}),
            },
          },
        ];
      }
      if (node.type === "hardBreak" || node.type === "horizontalRule")
        return [{ type: node.type }];
      const children = Array.isArray(node.content)
        ? node.content.flatMap((child) => walk(child, depth + 1))
        : [];
      if (node.type === "doc") return blocks(children);
      if (node.type === "paragraph")
        return [{ type: "paragraph", content: inline(children) }];
      if (node.type === "heading") {
        return [
          {
            type: "heading",
            attrs: { level: positiveInteger(attrs?.level, 6) ?? 2 },
            content: inline(children),
          },
        ];
      }
      if (node.type === "codeBlock") {
        const text = inline(children)
          .map(
            (child) => child.text ?? (child.type === "hardBreak" ? "\n" : ""),
          )
          .join("");
        return [
          {
            type: "codeBlock",
            attrs: {
              language:
                typeof attrs?.language === "string" &&
                /^[a-zA-Z0-9_+-]{1,100}$/.test(attrs.language)
                  ? attrs.language
                  : null,
            },
            content: text ? [{ type: "text", text }] : [],
          },
        ];
      }
      if (
        node.type === "blockquote" ||
        node.type === "listItem" ||
        node.type === "taskItem"
      ) {
        const content = blocks(children);
        return [
          {
            type: node.type,
            ...(node.type === "taskItem"
              ? { attrs: { checked: attrs?.checked === true } }
              : {}),
            content: content.length ? content : [{ type: "paragraph" }],
          },
        ];
      }
      if (
        node.type === "bulletList" ||
        node.type === "orderedList" ||
        node.type === "taskList"
      ) {
        const itemType = node.type === "taskList" ? "taskItem" : "listItem";
        return [
          {
            type: node.type,
            ...(node.type === "orderedList"
              ? {
                  attrs: {
                    start: positiveInteger(attrs?.start, 1_000_000) ?? 1,
                  },
                }
              : {}),
            content: children.map((child) =>
              child.type === itemType
                ? child
                : {
                    type: itemType,
                    ...(itemType === "taskItem"
                      ? { attrs: { checked: false } }
                      : {}),
                    content: blocks([child]),
                  },
            ),
          },
        ];
      }
      if (node.type === "tableCell" || node.type === "tableHeader") {
        const colwidth =
          Array.isArray(attrs?.colwidth) &&
          attrs.colwidth.length <= 100 &&
          attrs.colwidth.every((width) => positiveInteger(width))
            ? [...attrs.colwidth]
            : null;
        const content = blocks(children);
        return [
          {
            type: node.type,
            attrs: {
              colspan: positiveInteger(attrs?.colspan, 100) ?? 1,
              rowspan: positiveInteger(attrs?.rowspan, 100) ?? 1,
              colwidth,
            },
            content: content.length ? content : [{ type: "paragraph" }],
          },
        ];
      }
      if (node.type === "tableRow") {
        const cells = children.filter(
          (child) => child.type === "tableCell" || child.type === "tableHeader",
        );
        return cells.length ? [{ type: "tableRow", content: cells }] : [];
      }
      if (node.type === "table") {
        const rows = children.filter((child) => child.type === "tableRow");
        return rows.length ? [{ type: "table", content: rows }] : [];
      }
      return children;
    } finally {
      ancestors.delete(node);
    }
  };
  if (!record(content)) return null;
  return { type: "doc", content: blocks(walk(content, 0)) };
}

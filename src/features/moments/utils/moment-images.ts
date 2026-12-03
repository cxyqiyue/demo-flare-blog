import type { JSONContent } from "@tiptap/react";

export function collectImageUrls(json: unknown): string[] {
  const urls: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const n = node as {
      type?: string;
      attrs?: { src?: unknown };
      content?: unknown[];
    };
    const src = n.attrs?.src;
    if (
      n.type === "image" &&
      typeof src === "string" &&
      src &&
      !src.startsWith("blob:")
    )
      urls.push(src);
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(json);
  return urls;
}

/** Rehydrate independent gallery images only when opening an edit session.
 * Saving must collect the edited document alone so explicitly removed images stay removed.
 */
export function buildMomentEditorContent(
  content: JSONContent | null,
  images: readonly string[],
): JSONContent {
  const document = content ?? { type: "doc", content: [] };
  const seen = new Set(collectImageUrls(document));
  const appended: JSONContent[] = [];
  for (const src of images) {
    if (!src || src.startsWith("blob:") || seen.has(src)) continue;
    seen.add(src);
    appended.push({ type: "image", attrs: { src } });
  }
  return {
    ...document,
    type: "doc",
    content: [...(document.content ?? []), ...appended],
  };
}

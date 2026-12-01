export interface ParsedBookmark {
  name: string;
  url: string;
  folderPath: string[];
}

/**
 * Parse a browser-exported Netscape bookmark document. Folder lists are nested
 * DL elements; the current path is scoped to each DL so returning from a child
 * folder cannot leak that folder into its siblings.
 */
export function parseBookmarkHtml(
  html: string,
  parseDocument: (source: string) => Document = (source) =>
    new DOMParser().parseFromString(source, "text/html"),
): ParsedBookmark[] {
  const doc = parseDocument(html);
  const bookmarks: ParsedBookmark[] = [];

  const visitChildren = (
    node: Element,
    folderPath: string[],
    pendingFolder: { name?: string },
  ) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();

      if (tag === "dl") {
        const nextPath = pendingFolder.name
          ? [...folderPath, pendingFolder.name]
          : folderPath;
        pendingFolder.name = undefined;
        visitChildren(child, nextPath, {});
        continue;
      }

      if (tag === "dt") {
        const heading = Array.from(child.children).find((element) => {
          const childTag = element.tagName.toLowerCase();
          return childTag === "h3" || childTag === "h4";
        });
        const folderName = heading?.textContent?.trim();
        const anchor = child.querySelector("a");

        if (folderName) {
          pendingFolder.name = folderName;
          // Some exporters put the nested DL inside DT; the normal Netscape
          // format places it next to DT, so both layouts are handled below.
          visitChildren(child, folderPath, pendingFolder);
          continue;
        }

        pendingFolder.name = undefined;
        const url =
          anchor?.getAttribute("href")?.trim() ??
          anchor?.getAttribute("HREF")?.trim();
        const name = anchor?.textContent?.trim();
        if (url && name) bookmarks.push({ name, url, folderPath });

        // Preserve unusual exporter markup that wraps a list in DT.
        visitChildren(child, folderPath, pendingFolder);
        continue;
      }

      // Exporters commonly wrap DL children in P elements. Share the pending
      // folder state through these wrappers while each nested DL gets a fresh
      // state above.
      visitChildren(child, folderPath, pendingFolder);
    }
  };

  const root = doc.body?.children.length ? doc.body : doc.documentElement;
  if (root) visitChildren(root, [], {});
  return bookmarks;
}

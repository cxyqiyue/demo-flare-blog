import { DOMParser } from "linkedom";
import { describe, expect, it } from "vitest";
import { parseBookmarkHtml } from "./bookmark-import";

function parse(html: string) {
  const parser = new DOMParser();
  const document = parser.parseFromString(html, "text/html");
  return parseBookmarkHtml(html, () => document as unknown as Document);
}

describe("parseBookmarkHtml", () => {
  it("parses bookmarks in a root DL", () => {
    const bookmarks = parse(`
      <!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><A HREF="https://root.example">Root bookmark</A>
      </DL>
    `);

    expect(bookmarks).toEqual([
      {
        name: "Root bookmark",
        url: "https://root.example",
        folderPath: [],
      },
    ]);
  });

  it("scopes nested folders to their descendants and preserves sibling paths", () => {
    const bookmarks = parse(`
      <!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3>Folder A</H3>
        <DD><DL><p>
          <DT><A HREF="https://a.example">A</A>
          <DT><H3>Nested</H3>
          <DD><DL><p>
            <DT><A HREF="https://deep.example">Deep</A>
          </DL>
          <DT><A HREF="https://a-sibling.example">A sibling</A>
        </DL>
        <DT><H3>Folder B</H3>
        <DD><DL><p>
          <DT><A HREF="https://b.example">B</A>
        </DL>
      </DL>
    `);

    expect(
      bookmarks.map(({ name, folderPath }) => ({ name, folderPath })),
    ).toEqual([
      { name: "A", folderPath: ["Folder A"] },
      { name: "Deep", folderPath: ["Folder A", "Nested"] },
      { name: "A sibling", folderPath: ["Folder A"] },
      { name: "B", folderPath: ["Folder B"] },
    ]);
  });
});

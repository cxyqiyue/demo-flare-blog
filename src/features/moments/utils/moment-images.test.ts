import { describe, expect, it } from "vitest";
import { buildMomentEditorContent, collectImageUrls } from "./moment-images";

describe("moment editor image merge", () => {
  it("rehydrates independent images once and preserves body image order", () => {
    const result = buildMomentEditorContent(
      {
        type: "doc",
        content: [{ type: "image", attrs: { src: "/body.jpg" } }],
      },
      ["/gallery.jpg", "/body.jpg", "/gallery.jpg", "blob:pending"],
    );
    expect(collectImageUrls(result)).toEqual(["/body.jpg", "/gallery.jpg"]);
  });

  it("keeps explicit deletions on save because only the edited document is collected", () => {
    const initial = buildMomentEditorContent(null, [
      "/keep.jpg",
      "/remove.jpg",
    ]);
    const edited = { ...initial, content: initial.content?.slice(0, 1) };
    expect(collectImageUrls(edited)).toEqual(["/keep.jpg"]);
  });

  it("supports gallery-only content and empty documents", () => {
    expect(
      collectImageUrls(buildMomentEditorContent(null, ["/only.jpg"])),
    ).toEqual(["/only.jpg"]);
    expect(buildMomentEditorContent(null, []).content).toEqual([]);
  });
});

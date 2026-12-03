import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildPostHead } from "@/features/posts/utils/post-seo";
import { buildArticleJsonLd } from "./seo";

const marker =
  "</script><script>window.__auditMarker=1</script><!-- & \u2028\u2029";
const input = {
  authorName: marker,
  canonicalHref: `https://example.com/post/${marker}`,
  post: {
    slug: "post",
    title: marker,
    summary: marker,
    updatedAt: new Date("2026-01-02T00:00:00Z"),
    publishedAt: new Date("2026-01-01T00:00:00Z"),
    tags: [{ id: 1, name: marker, createdAt: new Date("2026-01-01T00:00:00Z") }],
  },
};

describe("Article structured data HTML boundary", () => {
  it("preserves literal text and URLs through JSON parsing", () => {
    const json = buildArticleJsonLd(input);
    expect(JSON.parse(json)).toMatchObject({
      headline: marker,
      description: marker,
      author: { name: marker },
      url: input.canonicalHref,
      mainEntityOfPage: { "@id": input.canonicalHref },
      keywords: [marker],
    });
    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
  });

  it("cannot close the script in the real post head payload", () => {
    const head = buildPostHead({
      ...input,
      post: { ...input.post, visibility: "public", gate: null },
    });
    expect(head.scripts).toHaveLength(1);
    const script = head.scripts[0];
    const html = renderToStaticMarkup(
      createElement("script", {
        type: script.type,
        dangerouslySetInnerHTML: { __html: script.children },
      }),
    );
    expect(html.match(/<script\b/g)).toHaveLength(1);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain("<script>window.__auditMarker");
    expect(JSON.parse(script.children).headline).toBe(marker);
  });
});

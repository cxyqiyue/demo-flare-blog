// @vitest-environment jsdom
import type { JSONContent } from "@tiptap/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderCommentReact as renderDefault } from "@/features/theme/themes/default/components/comments/view/comment-render";
import { renderCommentReact as renderFlare } from "@/features/theme/themes/flare/components/comments/view/comment-render";
import { renderCommentReact as renderFuwari } from "@/features/theme/themes/fuwari/components/comments/view/comment-render";

const dangerous: JSONContent = {
  type: "doc",
  content: [
    {
      type: "htmlBlock",
      attrs: {
        html: '<script>window.__attack=1</script><iframe srcdoc="evil"></iframe><svg onload="attack()"></svg>',
      },
    },
    {
      type: "codeBlock",
      attrs: {
        language: "html",
        highlightedHtml: '<img src=x onerror="attack()">',
      },
      content: [{ type: "text", text: "<img src=x onerror=attack()>" }],
    },
    {
      type: "paragraph",
      attrs: { style: "color:red", onclick: "attack()" },
      content: [
        { type: "text", text: "ordinary text", marks: [{ type: "bold" }] },
        {
          type: "text",
          text: "bad link",
          marks: [
            {
              type: "link",
              attrs: { href: "java\nscript:attack()", target: "_self" },
            },
          ],
        },
        {
          type: "text",
          text: "good link",
          marks: [
            {
              type: "link",
              attrs: { href: "https://example.com/safe", onclick: "attack()" },
            },
          ],
        },
      ],
    },
    {
      type: "image",
      attrs: { src: "javascript:attack()", onerror: "attack()" },
    },
    {
      type: "image",
      attrs: {
        src: "/images/safe.png",
        alt: "safe image",
        onerror: "attack()",
        HTMLAttributes: { onload: "attack()" },
      },
    },
  ],
};

describe.each([
  ["default", renderDefault],
  ["flare", renderFlare],
  ["fuwari", renderFuwari],
] as const)("%s legacy comment rendering", (_name, renderComment) => {
  it("renders comment text without activating legacy article HTML or hostile attributes", () => {
    const original = JSON.stringify(dangerous);
    const html = renderToStaticMarkup(
      createElement("div", null, renderComment(dangerous)),
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.querySelector("script,iframe,svg")).toBeNull();
    for (const element of container.querySelectorAll("*")) {
      expect(
        element.getAttributeNames().some((name) => /^on/i.test(name)),
      ).toBe(false);
      for (const name of ["href", "src"]) {
        expect(element.getAttribute(name) ?? "").not.toMatch(
          /^(javascript|data|vbscript):/i,
        );
      }
    }
    expect(container.textContent).toContain("ordinary text");
    expect(container.querySelector("strong")).not.toBeNull();
    expect(
      container.querySelector('a[href="https://example.com/safe"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('img[src="/images/safe.png"]'),
    ).not.toBeNull();
    expect(JSON.stringify(dangerous)).toBe(original);
  });
});

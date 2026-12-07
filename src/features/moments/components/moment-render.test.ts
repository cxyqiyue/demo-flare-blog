// @vitest-environment jsdom
import type { JSONContent } from "@tiptap/react";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { markdownToJsonContent } from "@/features/import-export/utils/markdown-parser";
import { MomentCard as DefaultCard } from "@/features/theme/themes/default/pages/moments/moment-card";
import { MomentCard as FlareCard } from "@/features/theme/themes/flare/pages/moments/moment-card";
import { MomentCard as FuwariCard } from "@/features/theme/themes/fuwari/pages/moments/moment-card";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  useSearch: () => ({}),
}));
vi.mock(
  "@/features/theme/themes/default/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/view/comment-section",
  () => ({ FuwariCommentSection: () => null }),
);

import { sanitizeCommentContent } from "@/features/comments/utils/comment-content";
import { getMomentExtensions } from "@/features/moments/components/moment-editor-config";
import { buildDefaultNodeMappings } from "@/features/theme/themes/default/components/content/render";
import { buildFlareNodeMappings } from "@/features/theme/themes/flare/components/content/render";
import { buildFuwariNodeMappings } from "@/features/theme/themes/fuwari/components/content/render";
import { sanitizeMomentContent } from "../utils/moment-content";
import { renderMomentReact } from "./moment-render";

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const richMoment: JSONContent = {
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2, onclick: "attack()" },
      content: [{ type: "text", text: "A Moment" }],
    },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Inline " },
        { type: "inlineMath", attrs: { latex: "x^2", onclick: "attack()" } },
        {
          type: "text",
          text: " marked",
          marks: [
            { type: "highlight", attrs: { color: "url(evil)" } },
            { type: "superscript" },
          ],
        },
      ],
    },
    { type: "blockMath", attrs: { latex: "E = mc^2" } },
    {
      type: "table",
      attrs: { style: "background:url(evil)" },
      content: [
        {
          type: "tableRow",
          content: [
            {
              type: "tableHeader",
              attrs: {
                colspan: 2,
                rowspan: 1,
                colwidth: [120, 120],
                style: "attack()",
                onclick: "attack()",
              },
              content: [paragraph("Column")],
            },
          ],
        },
        {
          type: "tableRow",
          content: [
            { type: "tableCell", content: [paragraph("First")] },
            { type: "tableCell", content: [paragraph("Second")] },
          ],
        },
      ],
    },
    {
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: true },
          content: [
            paragraph("Checked"),
            {
              type: "taskList",
              content: [
                {
                  type: "taskItem",
                  attrs: { checked: false },
                  content: [paragraph("Nested task")],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: "orderedList",
      attrs: { start: 3 },
      content: [{ type: "listItem", content: [paragraph("Ordered item")] }],
    },
    { type: "blockquote", content: [paragraph("Quoted")] },
    {
      type: "codeBlock",
      attrs: {
        language: "html",
        highlightedHtml: '<img src=x onerror="attack()">',
      },
      content: [{ type: "text", text: "<img src=x onerror=attack()>" }],
    },
    {
      type: "htmlBlock",
      attrs: {
        html: '<script>attack()</script><iframe srcdoc="evil"></iframe><svg id="untrusted-moment-svg" onload="attack()"></svg>',
      },
    },
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "unsafe link",
          marks: [
            {
              type: "link",
              attrs: {
                href: "java\nscript:attack()",
                target: "_self",
                onclick: "attack()",
              },
            },
          ],
        },
        {
          type: "text",
          text: "safe link",
          marks: [
            {
              type: "link",
              attrs: {
                href: "https://example.test/safe",
                target: "_self",
                rel: "opener",
                onclick: "attack()",
              },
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
        width: 200,
        onerror: "attack()",
        HTMLAttributes: { onload: "attack()" },
      },
    },
  ],
};

describe.each([
  ["Default", buildDefaultNodeMappings],
  ["Flare", buildFlareNodeMappings],
  ["Fuwari", buildFuwariNodeMappings],
] as const)("%s safe Moment rendering", (_theme, mappings) => {
  it("preserves the editor's rich structure without trusting raw node attributes", () => {
    const original = JSON.stringify(richMoment);
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      createElement("div", null, renderMomentReact(richMoment, mappings())),
    );
    expect(container.querySelector("h2")?.textContent).toBe("A Moment");
    expect(container.querySelector('[data-type="inline-math"]')).not.toBeNull();
    expect(container.querySelector('[data-type="block-math"]')).not.toBeNull();
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("th")?.colSpan).toBe(2);
    expect(container.querySelector("th")?.rowSpan).toBe(1);
    expect(container.querySelectorAll("td")).toHaveLength(2);
    expect(container.querySelectorAll('ul[data-type="taskList"]')).toHaveLength(
      2,
    );
    expect(
      container
        .querySelector('li[data-type="taskItem"]')
        ?.getAttribute("data-checked"),
    ).toBe("true");
    expect(container.querySelector("ol")?.start).toBe(3);
    expect(container.querySelector("blockquote")?.textContent).toBe("Quoted");
    expect(container.querySelector("mark")).not.toBeNull();
    expect(container.querySelector("sup")).not.toBeNull();
    expect(container.querySelector("pre")?.textContent).toContain(
      "<img src=x onerror=attack()>",
    );
    expect(
      container.querySelector(
        "script,iframe,svg#untrusted-moment-svg,img[src='x']",
      ),
    ).toBeNull();
    for (const element of container.querySelectorAll("*")) {
      expect(
        element.getAttributeNames().some((name) => /^on/i.test(name)),
      ).toBe(false);
      for (const name of ["href", "src"])
        expect(element.getAttribute(name) ?? "").not.toMatch(
          /^(javascript|data|vbscript):/i,
        );
    }
    const link = container.querySelector('a[href="https://example.test/safe"]');
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(
      container.querySelector('img[src="/images/safe.png"]'),
    ).not.toBeNull();
    expect(JSON.stringify(richMoment)).toBe(original);
  });
});

it("keeps invalid table dimensions/language attributes out and retains the strict Comment policy", () => {
  const safe = sanitizeMomentContent(richMoment);
  expect(JSON.stringify(safe)).not.toContain("highlightedHtml");
  expect(JSON.stringify(safe)).not.toContain('"style"');
  expect(JSON.stringify(safe)).not.toContain("onclick");
  const invalid = sanitizeMomentContent({
    type: "doc",
    content: [
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              {
                type: "tableCell",
                attrs: {
                  colspan: -1,
                  rowspan: Infinity,
                  colwidth: ["bad"],
                  style: "evil",
                },
                content: [paragraph("cell")],
              },
            ],
          },
        ],
      },
    ],
  });
  expect(invalid?.content?.[0].content?.[0].content?.[0].attrs).toEqual({
    colspan: 1,
    rowspan: 1,
    colwidth: null,
  });
  const comment = JSON.stringify(sanitizeCommentContent(richMoment));
  expect(comment).not.toContain('"inlineMath"');
  expect(comment).not.toContain('"blockMath"');
  expect(comment).not.toContain('"table"');
  expect(comment).not.toContain('"taskList"');
});

it("accepts the Moment editor's table, task and math extensions and safely bounds malformed input", () => {
  const extensions = getMomentExtensions();
  expect(extensions.map((extension) => extension.name)).toEqual(
    expect.arrayContaining(["table", "taskList", "taskItem", "Mathematics"]),
  );
  const cyclic: { type: string; content: unknown[] } = {
    type: "doc",
    content: [],
  };
  cyclic.content.push(cyclic, paragraph("retained"));
  expect(sanitizeMomentContent(cyclic)).toEqual({
    type: "doc",
    content: [paragraph("retained")],
  });
});

const markdownFixture = [
  "# Preserved Moment",
  "",
  "Inline $x^2$",
  "",
  "$$",
  "E = mc^2",
  "$$",
  "",
  "| A | B |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "- [x] Done",
  "- [ ] Todo",
  "",
  "```js",
  "console.log('retained')",
  "```",
].join("\n");

describe.each([
  ["Default", DefaultCard],
  ["Flare", FlareCard],
  ["Fuwari", FuwariCard],
] as const)("%s real Markdown Moment caller", (_theme, Card) => {
  it("renders parsed table, task and formula content through the actual card", async () => {
    const content = await markdownToJsonContent(markdownFixture);
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      createElement(Card, {
        moment: {
          id: 7,
          content,
          images: [],
          videoUrl: null,
          authorUserId: "owner",
          author: { id: "owner", name: "Owner", image: null },
          createdAt: new Date("2026-12-01"),
          updatedAt: new Date("2026-12-01"),
          likeCount: 0,
          commentCount: 0,
          isLiked: false,
        },
        isAdmin: false,
        isSuperAdmin: false,
        onToggleLike: async () => true,
        onDelete: async () => ({ deleted: false }),
        onUpdate: async () => ({ saved: false as const }),
      }),
    );
    expect(container.querySelector("h1")?.textContent).toBe("Preserved Moment");
    expect(container.querySelector('[data-type="inline-math"]')).not.toBeNull();
    expect(container.querySelector('[data-type="block-math"]')).not.toBeNull();
    expect(container.querySelector("table")?.textContent).toContain("A");
    expect(container.querySelectorAll('li[data-type="taskItem"]')).toHaveLength(
      2,
    );
    expect(
      container.querySelector('li[data-checked="true"]')?.textContent,
    ).toContain("Done");
    expect(container.querySelector("pre")?.textContent).toContain(
      "console.log('retained')",
    );
    expect(container.querySelector("script,iframe")).toBeNull();
  }, 20_000);
});

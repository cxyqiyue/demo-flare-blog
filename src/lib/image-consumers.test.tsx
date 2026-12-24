// @vitest-environment jsdom
import type { NodeViewProps } from "@tiptap/react";
import { type ComponentProps, createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";

vi.mock("@tiptap/react", () => ({
  NodeViewWrapper: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { ImageBlock } from "@/features/posts/editor/extensions/images/block";
import { NavigationPage } from "@/features/theme/themes/flare/pages/navigation/page";

function imageElement(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.querySelector("img");
}
function withOrigin(child: ReactNode) {
  return createElement(
    ImageRequestOriginContext.Provider,
    { value: "http://localhost:3000" },
    child,
  );
}
describe("navigation and editor image request boundaries", () => {
  it.each([
    [
      "http://127.0.0.1:4318/image/search.svg",
      "strict-origin-when-cross-origin",
    ],
    [
      "/api/navigation/favicon?domain=example.test",
      "strict-origin-when-cross-origin",
    ],
  ])("navigation emits the image policy before any request: %s", (src, policy) => {
    const props: ComponentProps<typeof NavigationPage> = {
      data: {
        engines: [
          {
            id: 1,
            name: "Search",
            domain: "example.test",
            iconUrl: src,
            urlTemplate: "https://example.test/?q={query}",
            enabled: true,
            isDefault: true,
            sortOrder: 0,
          },
        ],
        folders: [],
        bookmarks: [],
      },
      isAdmin: false,
      showBookmarks: false,
      publicState: { isPending: false, isError: false, onRetry: vi.fn() },
      bookmarksState: { isPending: false, isError: false, onRetry: vi.fn() },
    };
    const image = imageElement(
      renderToString(withOrigin(createElement(NavigationPage, props))),
    );
    expect(image?.getAttribute("referrerpolicy")).toBe(policy);
    expect(image?.getAttribute("crossorigin")).toBeNull();
  });
  it.each([
    [
      "http://127.0.0.1:4318/image/post-cover.svg",
      "strict-origin-when-cross-origin",
    ],
    ["/media/file/r2/local.png", "strict-origin-when-cross-origin"],
  ])("editor node view preserves local media and protects external images: %s", (src, policy) => {
    const props = {
      node: { attrs: { src, alt: "Editor photo" } },
      updateAttributes: vi.fn(),
      selected: false,
    } as unknown as NodeViewProps;
    const image = imageElement(
      renderToString(withOrigin(createElement(ImageBlock, props))),
    );
    expect(image?.getAttribute("referrerpolicy")).toBe(policy);
    expect(image?.getAttribute("crossorigin")).toBeNull();
  });
});

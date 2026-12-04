// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    className,
    children,
  }: {
    to: string;
    className?: string;
    children?: React.ReactNode;
  }) => React.createElement("a", { href: to, className }, children),
}));
vi.mock(
  "@/features/theme/themes/default/pages/friend-links/friend-link-card",
  () => ({ FriendLinkCard: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/pages/friend-links/friend-link-card",
  () => ({ FriendLinkCard: () => null }),
);

import { FriendLinksPage as DefaultPage } from "@/features/theme/themes/default/pages/friend-links/page";
import { FriendLinksPage as FlarePage } from "@/features/theme/themes/flare/pages/friend-links/page";
import { SiteInfoAndApplyRules } from "./site-info-and-apply-rules";

const siteInfo = {
  name: "Example",
  url: "https://example.com",
  email: "site@example.com",
};
const applyRules = Array.from({ length: 5 }, (_, index) => ({
  id: String(index),
  content: "申请条件 " + (index + 1),
}));

function render(element: React.ReactElement) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(element);
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("friend link information layout contracts", () => {
  it.each([
    "default",
    "flare",
    "fuwari",
  ])("keeps number and ideographic comma together for %s", (theme) => {
    vi.stubGlobal("__THEME_NAME__", theme);
    const root = render(
      React.createElement(SiteInfoAndApplyRules, { siteInfo, applyRules }),
    );
    const markers = root.querySelectorAll("tbody td:nth-child(2) span");
    expect(markers).toHaveLength(5);
    markers.forEach((marker, index) => {
      expect(marker.textContent).toBe(String(index + 1) + "、");
      expect(marker.classList.contains("whitespace-nowrap")).toBe(true);
      expect(marker.classList.contains("min-w-6")).toBe(true);
      expect(marker.classList.contains("shrink-0")).toBe(true);
      expect(marker.classList.contains("w-4")).toBe(false);
    });
    expect(root.querySelector("thead")?.textContent).toContain(
      "friend_links_apply_rules_title",
    );
  });

  it.each([
    ["default", DefaultPage],
    ["flare", FlarePage],
  ] as const)("uses the table bottom as the sole boundary before joining for %s", (theme, Page) => {
    vi.stubGlobal("__THEME_NAME__", theme);
    const root = render(
      React.createElement(Page, { links: [], siteInfo, applyRules }),
    );
    const lastCells = root.querySelectorAll("tbody tr:last-child td");
    expect(lastCells).toHaveLength(2);
    for (const cell of lastCells)
      expect(cell.classList.contains("border-b")).toBe(true);
    const heading = [...root.querySelectorAll("h2, h3")].find(
      (element) => element.textContent === "friend_links_join_title",
    );
    expect(heading).toBeDefined();
    const cta = heading?.parentElement?.parentElement;
    expect(cta?.classList.contains("border-t")).toBe(false);
    expect(cta?.querySelector('a[href="/submit-friend-link"]')).not.toBeNull();
  });
});

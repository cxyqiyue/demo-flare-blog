// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TableOfContents from "./table-of-contents";

const navigation = vi.hoisted(() => ({
  navigate: vi.fn(),
  scrollToHeading: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigation.navigate,
}));
vi.mock("@/hooks/use-active-toc", () => ({
  useActiveTOC: () => null,
}));
vi.mock("@/features/posts/utils/scroll-to-heading", () => ({
  scrollToHeadingWithRetry: navigation.scrollToHeading,
}));
vi.mock("@/paraglide/messages", () => ({
  m: { post_toc: () => "Table of contents" },
}));

const headers = [{ id: "section", text: "Section", level: 2 }];

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Flare TOC heading navigation", () => {
  it("uses the visible navbar bottom, preserves the hash, and closes its drawer", () => {
    const navbar = document.createElement("div");
    navbar.setAttribute("data-flare-navbar", "");
    vi.spyOn(navbar, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 12, 1200, 84),
    );
    const heading = document.createElement("h2");
    heading.id = "section";
    document.body.appendChild(navbar);
    document.body.appendChild(heading);
    const closeDrawer = vi.fn();
    render(
      createElement(TableOfContents, { headers, onNavigate: closeDrawer }),
    );
    const link = screen.getByRole("link", { name: "Section" });

    fireEvent.click(link);

    expect(link.getAttribute("href")).toBe("#section");
    expect(link.className).toContain("min-h-11");
    expect(navigation.scrollToHeading).toHaveBeenCalledExactlyOnceWith(
      heading,
      108,
    );
    expect(navigation.navigate).toHaveBeenCalledExactlyOnceWith({
      hash: "section",
      replace: true,
      hashScrollIntoView: false,
    });
    expect(closeDrawer).toHaveBeenCalledOnce();
  });

  it("keeps navigation and the drawer unchanged when a heading is absent", () => {
    const closeDrawer = vi.fn();
    render(
      createElement(TableOfContents, { headers, onNavigate: closeDrawer }),
    );

    fireEvent.click(screen.getByRole("link", { name: "Section" }));

    expect(navigation.scrollToHeading).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(closeDrawer).not.toHaveBeenCalled();
  });
});

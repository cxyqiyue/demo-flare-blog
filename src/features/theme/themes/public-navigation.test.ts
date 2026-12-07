// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavigationPageProps } from "../contract/pages/navigation";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/features/navigation/hooks/use-grid-pagination", () => ({
  useGridPagination: () => ({ containerRef: () => {}, pageSize: 20 }),
}));
vi.mock("@/features/navigation/components/favicon", () => ({
  getHostname: () => "example.test",
  useFaviconSource: () => ({ hasIcon: false }),
}));

import { NavigationPage as DefaultNavigation } from "./default/pages/navigation/page";
import { NavigationPage as FlareNavigation } from "./flare/pages/navigation/page";
import { NavigationPage as FuwariNavigation } from "./fuwari/pages/navigation/page";

function props(
  overrides: Partial<NavigationPageProps> = {},
): NavigationPageProps {
  return {
    data: {
      engines: [
        {
          id: 1,
          name: "Public engine",
          urlTemplate: "https://search.test/?q={query}",
          iconUrl: null,
          domain: "search.test",
          isDefault: true,
          enabled: true,
          sortOrder: 0,
        },
      ],
      folders: [],
      bookmarks: [
        {
          id: 2,
          name: "Private bookmark",
          url: "https://bookmark.test/",
          folderId: null,
          sortOrder: 0,
        },
      ],
    },
    isAdmin: true,
    showBookmarks: true,
    publicState: { isPending: false, isError: false, onRetry: vi.fn() },
    bookmarksState: { isPending: false, isError: false, onRetry: vi.fn() },
    ...overrides,
  };
}
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each([
  ["Default", DefaultNavigation],
  ["Flare", FlareNavigation],
  ["Fuwari", FuwariNavigation],
] as const)("%s navigation query states", (_name, NavigationPage) => {
  it("keeps public engines and cached bookmarks while both refreshes fail", () => {
    const publicRetry = vi.fn();
    const bookmarkRetry = vi.fn();
    render(
      createElement(
        NavigationPage,
        props({
          publicState: {
            isPending: false,
            isError: true,
            onRetry: publicRetry,
          },
          bookmarksState: {
            isPending: false,
            isError: true,
            onRetry: bookmarkRetry,
          },
        }),
      ),
    );
    expect(screen.getByRole("button", { name: /Public engine/ })).toBeDefined();
    expect(
      screen.getByRole("link", { name: /Private bookmark/ }),
    ).toBeDefined();
    fireEvent.click(
      within(screen.getByRole("alert", { name: "navigation_title" })).getByRole(
        "button",
        { name: "error_retry" },
      ),
    );
    expect(publicRetry).toHaveBeenCalledOnce();
    expect(bookmarkRetry).not.toHaveBeenCalled();
    fireEvent.click(
      within(
        screen.getByRole("alert", { name: "navigation_bookmarks" }),
      ).getByRole("button", { name: "error_retry" }),
    );
    expect(bookmarkRetry).toHaveBeenCalledOnce();
  });

  it("shows bookmark loading separately from successful public engines", () => {
    render(
      createElement(
        NavigationPage,
        props({
          data: { ...props().data, bookmarks: [] },
          showBookmarks: false,
          bookmarksState: { isPending: true, isError: false, onRetry: vi.fn() },
        }),
      ),
    );
    expect(
      screen.getByRole("status", { name: "navigation_bookmarks" }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: /Public engine/ })).toBeDefined();
    expect(screen.queryByText("navigation_no_bookmarks")).toBeNull();
  });

  it("does not display an empty-engine claim after a public error", () => {
    render(
      createElement(
        NavigationPage,
        props({
          data: { engines: [], folders: [], bookmarks: [] },
          isAdmin: false,
          showBookmarks: false,
          publicState: { isPending: false, isError: true, onRetry: vi.fn() },
        }),
      ),
    );
    expect(
      screen.getByRole("alert", { name: "navigation_title" }),
    ).toBeDefined();
    expect(screen.queryByText("navigation_no_engines")).toBeNull();
    expect(
      screen.queryByRole("alert", { name: "navigation_bookmarks" }),
    ).toBeNull();
  });
});

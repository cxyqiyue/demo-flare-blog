// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResultItem } from "@/features/theme/contract/pages/search";

// Preserve actual SearchPage children/sinks; routing itself is a separate boundary.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    className,
  }: {
    children: ReactNode;
    to: string;
    params?: { slug: string };
    className?: string;
  }) =>
    createElement(
      "a",
      { href: to.replace("$slug", params?.slug ?? ""), className },
      children,
    ),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { SearchPage as DefaultSearch } from "@/features/theme/themes/default/pages/search/page";
import { SearchPage as FlareSearch } from "@/features/theme/themes/flare/pages/search/page";
import { SearchPage as FuwariSearch } from "@/features/theme/themes/fuwari/pages/search/page";
import { buildSnippet } from "./search.utils";

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((media: string) => ({
      matches: false,
      media,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const payload = '<img src=x onerror="alert(1)"> & text';
describe.each([
  { name: "Default", Component: DefaultSearch },
  { name: "Flare", Component: FlareSearch },
  { name: "Fuwari", Component: FuwariSearch },
])("$name actual search sinks", ({ Component }) => {
  it.each([
    { branch: "no active terms", term: "", slice: 200, highlighted: false },
    {
      branch: "unmatched terms",
      term: "absent",
      slice: 200,
      highlighted: false,
    },
    {
      branch: "truncated raw fallback",
      term: "absent",
      slice: 4,
      highlighted: false,
    },
    {
      branch: "highlighted exact match",
      term: "img",
      slice: 200,
      highlighted: true,
    },
  ])("renders $branch as text without image/event nodes", ({
    term,
    slice,
    highlighted,
  }) => {
    const snippet = buildSnippet({
      text: payload,
      terms: [],
      fallbackTerm: term,
      options: { snippetSlice: slice },
    });
    const result: SearchResultItem = {
      post: {
        id: "one",
        slug: "one",
        title: payload,
        summary: payload,
        tags: [],
      },
      score: 1,
      matches: { title: snippet, summary: snippet, contentSnippet: snippet },
    };
    const { container } = render(
      createElement(Component, {
        query: "visible",
        results: [result],
        isSearching: false,
        isError: false,
        onRetry: vi.fn(),
        onQueryChange: vi.fn(),
        onSelectPost: vi.fn(),
        onBack: vi.fn(),
      }),
    );
    expect(
      container.querySelector("img, [onerror], [onload], script"),
    ).toBeNull();
    expect(container.textContent).toContain(slice === 4 ? "<img" : payload);
    expect(container.querySelectorAll("mark").length > 0).toBe(highlighted);
  });
});

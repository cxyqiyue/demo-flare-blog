// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SearchPageProps,
  SearchResultItem,
} from "../contract/pages/search";

vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params?: { slug: string };
  }) =>
    createElement(
      "a",
      { href: to.replace("$slug", params?.slug ?? "") },
      children,
    ),
}));
vi.mock("./flare/components/collapsible-chips", () => ({
  CollapsibleChips: ({ children }: { children: ReactNode }) => children,
}));

import { SearchPage as DefaultSearch } from "./default/pages/search/page";
import { SearchPage as FlareSearch } from "./flare/pages/search/page";
import { SearchPage as FuwariSearch } from "./fuwari/pages/search/page";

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
function props(overrides: Partial<SearchPageProps> = {}): SearchPageProps {
  return {
    query: "query",
    results: [],
    isSearching: false,
    isError: false,
    onRetry: vi.fn(),
    onQueryChange: vi.fn(),
    onSelectPost: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  };
}
const result: SearchResultItem = {
  post: {
    id: "1",
    slug: "post-one",
    title: "Post one",
    summary: null,
    tags: [],
  },
  score: 1,
  matches: { title: null, summary: null, contentSnippet: null },
};

describe.each([
  ["Default", DefaultSearch],
  ["Flare", FlareSearch],
  ["Fuwari", FuwariSearch],
] as const)("%s search states", (_name, SearchPage) => {
  it("exposes a labeled input and forwards local edits", () => {
    const p = props();
    render(createElement(SearchPage, p));
    fireEvent.change(
      screen.getByRole("searchbox", { name: "search_input_label" }),
      { target: { value: "edited" } },
    );
    expect(p.onQueryChange).toHaveBeenCalledWith("edited");
  });
  it("shows loading without declaring empty", () => {
    render(createElement(SearchPage, props({ isSearching: true })));
    expect(screen.getAllByText("posts_loading").length).toBeGreaterThan(0);
    expect(screen.queryByText(/search_no_results/)).toBeNull();
  });
  it("shows an actionable error instead of empty results", () => {
    const p = props({ isError: true });
    render(createElement(SearchPage, p));
    expect(screen.getByRole("alert").textContent).toContain("search_failed");
    expect(screen.queryByText(/search_no_results/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(p.onRetry).toHaveBeenCalledOnce();
  });
  it("shows empty only when a nonblank query finishes successfully", () => {
    const view = render(createElement(SearchPage, props()));
    expect(screen.getAllByText(/search_no_results/).length).toBeGreaterThan(0);
    view.rerender(createElement(SearchPage, props({ query: "  " })));
    expect(screen.queryByText(/search_no_results/)).toBeNull();
  });
});

it("uses a focusable native Default result button", () => {
  const p = props({ results: [result] });
  render(createElement(DefaultSearch, p));
  const button = screen.getByRole("button", {
    name: "Post one",
  }) as HTMLButtonElement;
  expect(button.type).toBe("button");
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(p.onSelectPost).toHaveBeenCalledWith("post-one");
});

describe.each([
  ["Default", DefaultSearch],
  ["Flare", FlareSearch],
  ["Fuwari", FuwariSearch],
] as const)("%s search composition", (_name, SearchPage) => {
  it("keeps IME edits local and cancels an earlier route debounce", () => {
    const cancelPending = vi.fn();
    const p = props({
      results: [result],
      onQueryCompositionStart: cancelPending,
    });
    render(createElement(SearchPage, p));
    const input = screen.getByRole("searchbox");
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "中文" } });
    expect(cancelPending).toHaveBeenCalledOnce();
    expect(p.onQueryChange).not.toHaveBeenCalled();
    expect(screen.queryByText("Post one")).toBeNull();
    expect(screen.queryByText(/search_no_results/)).toBeNull();
    fireEvent.compositionEnd(input);
    expect(p.onQueryChange).toHaveBeenCalledExactlyOnceWith("中文");
  });

  it("clears composition without allowing a late end to repopulate the query", () => {
    const p = props();
    render(createElement(SearchPage, p));
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "unfinished" } });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.compositionEnd(input, { target: { value: "old final" } });
    fireEvent.change(input, { target: { value: "old final" } });
    expect(input.value).toBe("");
    expect(p.onQueryChange).toHaveBeenCalledExactlyOnceWith("");
    fireEvent.change(input, { target: { value: "next search" } });
    expect(p.onQueryChange).toHaveBeenLastCalledWith("next search");
  });

  it.each([
    "clear",
    "history",
  ] as const)("resumes ordinary input after %s when compositionend is missing", (cancel) => {
    const p = props();
    const view = render(createElement(SearchPage, p));
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.compositionStart(input);
    fireEvent.input(input, {
      target: { value: "unfinished" },
      isComposing: true,
    });
    if (cancel === "clear") fireEvent.change(input, { target: { value: "" } });
    else view.rerender(createElement(SearchPage, { ...p, query: "history" }));
    fireEvent.input(input, {
      target: { value: "old composing input" },
      isComposing: true,
    });
    expect(input.value).toBe(cancel === "clear" ? "" : "history");
    expect(p.onQueryChange).not.toHaveBeenCalledWith("old composing input");
    fireEvent.input(input, {
      target: { value: "next search" },
      isComposing: false,
    });
    fireEvent.input(input, {
      target: { value: "next search updated" },
      isComposing: false,
    });
    expect(input.value).toBe("next search updated");
    expect(p.onQueryChange).toHaveBeenLastCalledWith("next search updated");
    expect(p.onQueryChange).toHaveBeenCalledTimes(cancel === "clear" ? 3 : 2);
  });

  it.each([
    ["clear", "insertFromPaste"],
    ["history", "insertFromPaste"],
    ["clear", "insertText"],
    ["history", "insertText"],
  ] as const)("accepts same-value %s edits of type %s after an end without a trailing input", (cancel, inputType) => {
    const p = props();
    const view = render(createElement(SearchPage, p));
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.compositionStart(input);
    fireEvent.input(input, {
      target: { value: "unfinished" },
      isComposing: true,
    });
    if (cancel === "clear") fireEvent.change(input, { target: { value: "" } });
    else view.rerender(createElement(SearchPage, { ...p, query: "history" }));
    fireEvent.compositionEnd(input, { target: { value: "old final" } });
    expect(input.value).toBe(cancel === "clear" ? "" : "history");
    fireEvent.input(input, {
      target: { value: "old final" },
      isComposing: false,
      inputType,
    });
    expect(input.value).toBe("old final");
    expect(p.onQueryChange).toHaveBeenLastCalledWith("old final");
    expect(p.onQueryChange).toHaveBeenCalledTimes(cancel === "clear" ? 2 : 1);
  });

  it("lets external URL values supersede composition without recommitting it", () => {
    const p = props();
    const view = render(createElement(SearchPage, p));
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "unfinished" } });
    view.rerender(createElement(SearchPage, { ...p, query: "history" }));
    expect(input.value).toBe("history");
    fireEvent.compositionEnd(input, { target: { value: "old final" } });
    fireEvent.change(input, { target: { value: "old final" } });
    expect(input.value).toBe("history");
    expect(p.onQueryChange).not.toHaveBeenCalled();
  });
});

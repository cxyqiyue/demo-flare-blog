// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ComponentProps, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PostsPageProps,
  SearchPageProps,
} from "@/features/theme/contract/pages";

const queries = vi.hoisted(() => ({
  categories: {
    data: undefined as
      | Array<{ id: number; name: string; postCount: number }>
      | undefined,
    isPending: false,
    isSuccess: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  tags: {
    data: undefined as
      | Array<{ id: number; name: string; postCount: number }>
      | undefined,
    isPending: false,
    isSuccess: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: string[] }) =>
    options.queryKey[0] === "categories" ? queries.categories : queries.tags,
}));
vi.mock("@/features/categories/queries", () => ({
  categoriesQueryOptions: { queryKey: ["categories"] },
}));
vi.mock("@/features/tags/queries", () => ({
  tagsQueryOptions: { queryKey: ["tags"] },
}));
vi.mock("@/features/moments/queries", () => ({
  publicMomentsPageQuery: () => ({ queryKey: ["moments"] }),
}));
vi.mock("@/features/posts/utils/content", () => ({
  convertToPlainText: () => "",
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (args?: { name?: string; count?: number }) =>
        `${String(key)}${args?.name ? ` ${args.name}` : ""}${args?.count !== undefined ? ` ${args.count}` : ""}`,
    },
  ),
}));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: ComponentProps<"a"> & {
    to: string;
    params?: { slug: string };
    search?: Record<string, string | number>;
  }) => {
    const query = new URLSearchParams(
      Object.entries(search ?? {}).map(([key, value]) => [key, String(value)]),
    ).toString();
    const href =
      to.replace("$slug", params?.slug ?? "") + (query ? `?${query}` : "");
    return createElement("a", { ...props, href }, children);
  },
}));
vi.mock("../components/post-cover", () => ({ PostCover: () => null }));

import { PostsPage } from "../pages/posts/page";
import { SearchPage } from "../pages/search/page";
import { IndexWidgets } from "./index-widgets";

const post = {
  id: 1,
  title: "A loaded post",
  slug: "loaded",
  publishedAt: new Date("2026-12-01T00:00:00Z"),
} as PostsPageProps["posts"][number];
function archive(overrides: Partial<PostsPageProps> = {}) {
  return createElement(PostsPage, {
    posts: [post],
    tags: [],
    categories: [],
    onTagClick: vi.fn(),
    onCategoryClick: vi.fn(),
    onClearFilters: vi.fn(),
    hasNextPage: true,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    ...overrides,
  });
}
function search(overrides: Partial<SearchPageProps> = {}) {
  return createElement(SearchPage, {
    query: "",
    results: [],
    isSearching: false,
    isError: false,
    onRetry: vi.fn(),
    onQueryChange: vi.fn(),
    onSelectPost: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  });
}
beforeEach(() => {
  for (const query of Object.values(queries)) {
    query.data = undefined;
    query.isPending = false;
    query.isSuccess = false;
    query.isError = false;
    query.isFetching = false;
    query.refetch.mockReset();
  }
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const width = this.classList.contains("flare-chip-row")
        ? 300
        : this.classList.contains("flare-chip-toggle")
          ? 60
          : 80;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 44,
        width,
        height: 44,
        toJSON: () => ({}),
      };
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Flare archive discovery", () => {
  it("puts available filters before posts and labels the count as loaded posts", () => {
    const onCategoryClick = vi.fn();
    const onTagClick = vi.fn();
    render(
      archive({
        categories: [
          { id: 1, name: "Available category", postCount: 2 },
          { id: 2, name: "Unused category", postCount: 0 },
        ],
        tags: [{ id: 3, name: "Available tag", postCount: 7 }],
        onCategoryClick,
        onTagClick,
      }),
    );
    const filters = screen.getByRole("region", { name: "flare_posts_filters" });
    const postLink = screen.getByRole("link", { name: /A loaded post/ });
    expect(
      filters.compareDocumentPosition(postLink) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("flare_posts_loaded_count 1")).toBeTruthy();
    expect(screen.queryByText("Unused category")).toBeNull();
    fireEvent.click(
      within(filters).getByRole("button", { name: /Available category/ }),
    );
    fireEvent.click(
      within(filters).getByRole("button", { name: "#Available tag" }),
    );
    expect(onCategoryClick).toHaveBeenCalledExactlyOnceWith(
      "Available category",
    );
    expect(onTagClick).toHaveBeenCalledExactlyOnceWith("Available tag");
  });

  it("keeps missing active filters removable even when no posts match", () => {
    const onCategoryClick = vi.fn();
    const onTagClick = vi.fn();
    const onClearFilters = vi.fn();
    render(
      archive({
        posts: [],
        categories: [{ id: 1, name: "Empty category", postCount: 0 }],
        selectedCategory: "Empty category",
        selectedTag: "Missing tag",
        onCategoryClick,
        onTagClick,
        onClearFilters,
        hasNextPage: false,
      }),
    );
    expect(screen.getByText("posts_no_posts")).toBeTruthy();
    expect(
      screen.queryByRole("group", { name: "categories_title" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "search_filter_clear_category Empty category",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "search_filter_clear_tag Missing tag",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "flare_posts_clear_filters" }),
    );
    expect(onCategoryClick).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(onTagClick).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(onClearFilters).toHaveBeenCalledOnce();
  });

  it("marks selected choices and leaves the route responsible for toggling them", () => {
    const onCategoryClick = vi.fn();
    const onTagClick = vi.fn();
    render(
      archive({
        categories: [{ id: 1, name: "Selected category", postCount: 1 }],
        tags: [{ id: 2, name: "Selected tag", postCount: 1 }],
        selectedCategory: "Selected category",
        selectedTag: "Selected tag",
        onCategoryClick,
        onTagClick,
      }),
    );
    const category = within(
      screen.getByRole("group", { name: "categories_title" }),
    ).getByRole("button", { name: /Selected category/ });
    const tag = within(
      screen.getByRole("group", { name: "tags_title" }),
    ).getByRole("button", { name: "#Selected tag" });
    expect(category.getAttribute("aria-pressed")).toBe("true");
    expect(tag.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(category);
    fireEvent.click(tag);
    expect(onCategoryClick).toHaveBeenCalledExactlyOnceWith(
      "Selected category",
    );
    expect(onTagClick).toHaveBeenCalledExactlyOnceWith("Selected tag");
  });

  it("keeps clipped choices inert until the real chip expander opens", () => {
    render(
      archive({
        tags: Array.from({ length: 5 }, (_, id) => ({
          id,
          name: `Tag ${id}`,
          postCount: 1,
        })),
      }),
    );
    const tags = screen.getByRole("group", { name: "tags_title" });
    const lastChip = within(tags).getByText("#Tag 4").closest("li");
    expect(lastChip?.hasAttribute("inert")).toBe(true);
    const toggle = within(tags).getByRole("button", {
      name: "flare_chips_more",
    });
    fireEvent.click(toggle);
    expect(lastChip?.hasAttribute("inert")).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(lastChip?.hasAttribute("inert")).toBe(true);
  });

  it("omits an empty filter panel when there are no choices or active filters", () => {
    render(
      archive({
        categories: [{ id: 1, name: "Empty category", postCount: 0 }],
      }),
    );
    expect(
      screen.queryByRole("region", { name: "flare_posts_filters" }),
    ).toBeNull();
  });
});

describe("Flare search discovery", () => {
  it("guides an empty query to the archive without reporting zero results", () => {
    render(search({ query: "   " }));
    expect(screen.getByText("flare_search_intro")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "flare_search_browse_posts" })
        .getAttribute("href"),
    ).toBe("/posts");
    expect(screen.queryByText(/search_no_results/)).toBeNull();
    expect(document.querySelector(".flare-count")).toBeNull();
  });

  it("shows guidance after clearing input without changing route-owned query behavior", () => {
    const onQueryChange = vi.fn();
    render(search({ query: "old query", onQueryChange }));
    expect(screen.queryByText("flare_search_intro")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "tag_manager_clear_search" }),
    );
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith("");
    expect(screen.getByText("flare_search_intro")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  });
});

describe("Flare taxonomy recovery", () => {
  it.each(["categories", "tags"] as const)("keeps %s loading distinct from successful empty", (kind) => {
    queries[kind].isPending = true;
    const view = render(createElement(IndexWidgets));
    const region = screen.getByRole("region", { name: `${kind}_title` });
    expect(within(region).getByRole("status").textContent).toBe("posts_loading");
    expect(within(region).queryByText(`${kind}_empty`)).toBeNull();
    queries[kind].isPending = false;
    queries[kind].isSuccess = true;
    queries[kind].data = [];
    view.rerender(createElement(IndexWidgets));
    expect(within(region).getByRole("status").textContent).toBe(`${kind}_empty`);
    expect(within(region).queryByRole("alert")).toBeNull();
  });

  it("shows successful empty categories and filters categories with no public posts", () => {
    queries.categories.isSuccess = true;
    queries.categories.data = [
      { id: 1, name: "No public posts", postCount: 0 },
    ];
    const view = render(createElement(IndexWidgets));
    const region = screen.getByRole("region", { name: "categories_title" });
    expect(within(region).getByRole("status").textContent).toBe("categories_empty");
    expect(within(region).queryByRole("link")).toBeNull();
    queries.categories.data.push({
      id: 2,
      name: "Public category",
      postCount: 2,
    });
    view.rerender(createElement(IndexWidgets));
    expect(screen.queryByText("No public posts")).toBeNull();
    expect(
      screen
        .getByRole("link", { name: /Public category/ })
        .getAttribute("href"),
    ).toBe("/posts?categoryName=Public+category");
  });

  it.each([
    "categories",
    "tags",
  ] as const)("keeps %s failures distinct from empty and offers retry", (kind) => {
    queries[kind].isError = true;
    render(createElement(IndexWidgets));
    const region = screen.getByRole("region", { name: `${kind}_title` });
    expect(within(region).getByRole("alert").textContent).toContain(
      `flare_${kind}_load_failed`,
    );
    expect(within(region).queryByText(`${kind}_empty`)).toBeNull();
    fireEvent.click(
      within(region).getByRole("button", { name: "error_retry" }),
    );
    expect(queries[kind].refetch).toHaveBeenCalledOnce();
  });

  it.each([
    "categories",
    "tags",
  ] as const)("retains cached %s and disables retry while fetching", (kind) => {
    queries[kind].data = [{ id: 1, name: "Cached choice", postCount: 2 }];
    queries[kind].isError = true;
    queries[kind].isFetching = true;
    render(createElement(IndexWidgets));
    const region = screen.getByRole("region", { name: `${kind}_title` });
    const choice = within(region).getByRole("link", { name: /Cached choice/ });
    expect(choice.getAttribute("href")).toContain(
      kind === "categories" ? "categoryName=" : "tagName=",
    );
    expect(within(region).getByRole("alert")).toBeTruthy();
    const retry = within(region).getByRole("button", {
      name: "error_retrying",
    }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    fireEvent.click(retry);
    expect(queries[kind].refetch).not.toHaveBeenCalled();
  });
});

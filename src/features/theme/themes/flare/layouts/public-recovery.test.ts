// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostsPageProps } from "@/features/theme/contract/pages";

const probe = vi.hoisted(() => ({
  query: {
    data: undefined as
      | {
          items: Array<{
            id: number;
            createdAt: Date;
            content: null;
            images: string[];
            videoUrl: null;
          }>;
        }
      | undefined,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => probe.query }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({
    to,
    params,
    search,
    hash,
    children,
    ...props
  }: ComponentProps<"a"> & {
    to: string;
    params?: { slug: string };
    search?: { momentId?: number };
    hash?: string;
  }) => {
    const href =
      to.replace("$slug", params?.slug ?? "") +
      (search?.momentId ? `?momentId=${search.momentId}` : "") +
      (hash ? `#${hash}` : "");
    return createElement("a", { ...props, href }, children);
  },
}));
vi.mock("@/features/categories/queries", () => ({
  categoriesQueryOptions: {},
}));
vi.mock("@/features/tags/queries", () => ({ tagsQueryOptions: {} }));
vi.mock("@/features/moments/queries", () => ({
  publicMomentsPageQuery: () => ({}),
}));
vi.mock("@/features/posts/utils/content", () => ({
  convertToPlainText: () => "",
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (args?: { name?: string }) =>
        `${String(key)}${args?.name ? ` ${args.name}` : ""}`,
    },
  ),
}));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
vi.mock("../components/collapsible-chips", () => ({
  CollapsibleChips: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("../components/post-cover", () => ({ PostCover: () => null }));

import { PostsPage } from "../pages/posts/page";
import { LatestMoments } from "./index-widgets";

const post = {
  id: 1,
  title: "A retained archive title",
  slug: "retained",
  publishedAt: new Date("2026-12-01"),
} as PostsPageProps["posts"][number];
function archive(overrides: Partial<PostsPageProps> = {}) {
  return createElement(PostsPage, {
    posts: [post],
    tags: [],
    onTagClick: vi.fn(),
    hasNextPage: true,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    ...overrides,
  });
}
beforeEach(() => {
  probe.query = {
    data: undefined,
    isError: false,
    isFetching: false,
    isPending: false,
    refetch: vi.fn(),
  };
});
afterEach(cleanup);

describe("Flare public recovery", () => {
  it("keeps loaded archive posts and offers one retry after a next-page failure", () => {
    const retry = vi.fn();
    render(archive({ isFetchNextPageError: true, fetchNextPage: retry }));
    expect(
      screen
        .getByRole("link", { name: /A retained archive title/ })
        .getAttribute("href"),
    ).toBe("/post/retained");
    expect(screen.getByRole("alert").textContent).toContain(
      "flare_posts_next_page_failed",
    );
    expect(screen.queryByText("posts_no_posts")).toBeNull();
    expect(screen.queryByText("posts_end")).toBeNull();
    expect(screen.queryByRole("button", { name: "tags_expand" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("keeps the archive retry disabled during an in-flight recovery", () => {
    const retry = vi.fn();
    render(
      archive({
        isFetchNextPageError: true,
        isFetchingNextPage: true,
        fetchNextPage: retry,
      }),
    );
    const button = screen.getByRole("button", {
      name: "error_retrying",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(retry).not.toHaveBeenCalled();
  });

  it("keeps active empty-result filters removable", () => {
    const category = vi.fn();
    const tag = vi.fn();
    render(
      archive({
        posts: [],
        selectedCategory: "Empty category",
        selectedTag: "Empty tag",
        onCategoryClick: category,
        onTagClick: tag,
        hasNextPage: false,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "search_filter_clear_category Empty category",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "search_filter_clear_tag Empty tag" }),
    );
    expect(category).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(tag).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("shows recent-moment errors separately from empty and supports retry", () => {
    probe.query.isError = true;
    render(createElement(LatestMoments));
    expect(screen.getByRole("alert").textContent).toContain(
      "flare_recent_moments_failed",
    );
    expect(screen.queryByText("moments_empty")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(probe.query.refetch).toHaveBeenCalledOnce();
  });

  it("retains stale recent moments with their real deep links during recovery", () => {
    probe.query.data = {
      items: [
        {
          id: 7,
          createdAt: new Date("2026-12-01"),
          content: null,
          images: [],
          videoUrl: null,
        },
      ],
    };
    probe.query.isError = true;
    probe.query.isFetching = true;
    render(createElement(LatestMoments));
    expect(
      screen
        .getByRole("link", { name: /moments_generic/ })
        .getAttribute("href"),
    ).toBe("/moments?momentId=7#moment-7");
    const retry = screen.getByRole("button", {
      name: "error_retrying",
    }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    fireEvent.click(retry);
    expect(probe.query.refetch).not.toHaveBeenCalled();
    expect(screen.queryByText("moments_empty")).toBeNull();
  });

  it.each([
    true,
    false,
  ])("announces recent loading/empty independently of failures (pending=%s)", (pending) => {
    probe.query.isPending = pending;
    render(createElement(LatestMoments));
    expect(screen.getByRole("status").textContent).toBe(
      pending ? "posts_loading" : "moments_empty",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

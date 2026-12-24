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
            content: string | null;
            images: string[];
            videoUrl: string | null;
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
  convertToPlainText: (content: string | null) => content ?? "",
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

  it("recovers a failed recent thumbnail without changing its deep link", () => {
    probe.query.data = {
      items: [
        {
          id: 9,
          createdAt: new Date("2026-12-02"),
          content: null,
          images: ["https://cdn.example.test/moment.jpg"],
          videoUrl: null,
        },
      ],
    };
    const view = render(createElement(LatestMoments));
    const link = screen.getByRole("link", { name: /moments_image/ });
    const image = view.container.querySelector("img");
    expect(link.getAttribute("href")).toBe("/moments?momentId=9#moment-9");
    expect(image?.getAttribute("src")).toBe(
      "https://cdn.example.test/moment.jpg",
    );
    expect(image?.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );

    fireEvent.error(image as HTMLImageElement);
    expect(view.container.querySelector("img")).toBeNull();
    expect(
      screen.getByRole("img", { name: "flare_image_load_failed" }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "error_retry" })).toBeDefined();
    expect(link.getAttribute("href")).toBe("/moments?momentId=9#moment-9");

    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.example.test/moment.jpg",
    );
    expect(screen.queryByRole("button", { name: "error_retry" })).toBeNull();
  });

  it("reveals a thumbnail that completed before hydration handlers attached", () => {
    const completeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      "complete",
    );
    const naturalWidthDescriptor = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      "naturalWidth",
    );
    Object.defineProperty(HTMLImageElement.prototype, "complete", {
      configurable: true,
      get: () => true,
    });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", {
      configurable: true,
      get: () => 640,
    });

    try {
      probe.query.data = {
        items: [
          {
            id: 12,
            createdAt: new Date("2026-12-02"),
            content: null,
            images: ["https://cdn.example.test/cached.jpg"],
            videoUrl: null,
          },
        ],
      };
      const view = render(createElement(LatestMoments));
      expect(view.container.querySelector("img")?.className).not.toContain(
        "opacity-0",
      );
      expect(
        screen.queryByRole("img", { name: "flare_image_load_failed" }),
      ).toBeNull();
    } finally {
      if (completeDescriptor) {
        Object.defineProperty(
          HTMLImageElement.prototype,
          "complete",
          completeDescriptor,
        );
      } else {
        Reflect.deleteProperty(HTMLImageElement.prototype, "complete");
      }
      if (naturalWidthDescriptor) {
        Object.defineProperty(
          HTMLImageElement.prototype,
          "naturalWidth",
          naturalWidthDescriptor,
        );
      } else {
        Reflect.deleteProperty(HTMLImageElement.prototype, "naturalWidth");
      }
    }
  });

  it("keeps a video type label when recent content has a summary", () => {
    probe.query.data = {
      items: [
        {
          id: 13,
          createdAt: new Date("2026-12-02"),
          content: "A video update",
          images: [],
          videoUrl: "https://video.example.test/watch/13",
        },
      ],
    };
    render(createElement(LatestMoments));
    expect(screen.getByText("A video update")).toBeDefined();
    expect(screen.getByText("moments_video")).toBeDefined();
  });

  it("clears a thumbnail failure when the moment image source changes", () => {
    probe.query.data = {
      items: [
        {
          id: 10,
          createdAt: new Date("2026-12-02"),
          content: null,
          images: ["https://cdn.example.test/old.jpg"],
          videoUrl: null,
        },
      ],
    };
    const view = render(createElement(LatestMoments));
    fireEvent.error(view.container.querySelector("img") as HTMLImageElement);
    expect(screen.getByRole("button", { name: "error_retry" })).toBeDefined();

    probe.query.data = {
      items: [
        {
          id: 10,
          createdAt: new Date("2026-12-02"),
          content: null,
          images: ["https://cdn.example.test/new.jpg"],
          videoUrl: null,
        },
      ],
    };
    view.rerender(createElement(LatestMoments));

    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.example.test/new.jpg",
    );
    expect(screen.queryByRole("button", { name: "error_retry" })).toBeNull();
  });
});

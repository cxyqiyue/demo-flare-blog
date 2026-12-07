// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  useRouteContext: () => ({
    siteConfig: { social: [], author: "A", description: "Blog" },
  }),
}));
vi.mock("@/features/pageview/queries", () => ({
  useViewCounts: () => ({ data: {}, isPending: false }),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_target, key) => (args?: Record<string, unknown>) =>
        args?.name ? `${String(key)} ${args.name}` : String(key),
    },
  ),
}));
vi.mock("@/features/theme/themes/default/components/post-item", () => ({
  PostItem: () => null,
}));
vi.mock("@/features/theme/themes/flare/components/post-item", () => ({
  PostItem: () => null,
}));
vi.mock("@/features/theme/themes/fuwari/components/post-card", () => ({
  PostCard: () => null,
}));
vi.mock(
  "@/features/theme/themes/fuwari/components/archive/archive-panel",
  () => ({ ArchivePanel: () => null }),
);
vi.mock("@/features/theme/themes/default/pages/moments/moment-card", () => ({
  MomentCard: () => null,
}));
vi.mock(
  "@/features/theme/themes/default/pages/moments/moment-composer",
  () => ({ MomentComposer: () => null }),
);
vi.mock("@/features/theme/themes/flare/pages/moments/moment-card", () => ({
  MomentCard: () => null,
}));
vi.mock("@/features/theme/themes/flare/pages/moments/moment-composer", () => ({
  MomentComposer: () => null,
}));
vi.mock("@/features/theme/themes/fuwari/pages/moments/moment-card", () => ({
  MomentCard: () => null,
}));
vi.mock("@/features/theme/themes/fuwari/pages/moments/moment-composer", () => ({
  MomentComposer: () => null,
}));

import { HomePage as DefaultHome } from "./default/pages/home/page";
import { MomentsPage as DefaultMoments } from "./default/pages/moments/page";
import { PostsPage as DefaultPosts } from "./default/pages/posts/page";
import { HomePage as FlareHome } from "./flare/pages/home/page";
import { MomentsPage as FlareMoments } from "./flare/pages/moments/page";
import { HomePage as FuwariHome } from "./fuwari/pages/home/page";
import { MomentsPage as FuwariMoments } from "./fuwari/pages/moments/page";
import { PostsPage as FuwariPosts } from "./fuwari/pages/posts/page";

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe.each([
  ["default", DefaultHome, DefaultMoments],
  ["flare", FlareHome, FlareMoments],
  ["fuwari", FuwariHome, FuwariMoments],
] as const)("%s empty public lists", (_name, Home, Moments) => {
  it("keeps navigation usable when the homepage becomes empty on page two", () => {
    const onPageChange = vi.fn();
    render(
      createElement(Home, {
        posts: [],
        page: 2,
        pageSize: 10,
        total: 0,
        hasPrevPage: true,
        hasNextPage: false,
        onPageChange,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "pagination_prev" }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });
  it("keeps a return path after deleting the last item on a moments page", () => {
    const onPageChange = vi.fn();
    render(
      createElement(Moments, {
        moments: [],
        page: 2,
        pageSize: 5,
        total: 0,
        hasPrevPage: true,
        hasNextPage: false,
        onPageChange,
        isAdmin: false,
        isSuperAdmin: false,
        currentUserId: null,
        onToggleLike: async () => true,
        onCreateMoment: async () => true,
        onUpdateMoment: async () => ({
          saved: true as const,
          saveToken: "saved-token",
        }),
        onDeleteMoment: async () => ({ deleted: true as const }),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "pagination_prev" }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });
});
describe.each([
  ["default", DefaultPosts],
  ["fuwari", FuwariPosts],
] as const)("%s archive filters", (_name, Page) => {
  it("shows and clears a category even when it has no results", () => {
    const onCategoryClick = vi.fn();
    render(
      createElement(Page, {
        posts: [],
        tags: [],
        selectedCategory: "TypeScript",
        onCategoryClick,
        onTagClick: vi.fn(),
        onClearFilters: vi.fn(),
        hasNextPage: false,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        fetchNextPage: vi.fn(),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "search_filter_clear_category TypeScript",
      }),
    );
    expect(onCategoryClick).toHaveBeenCalledWith(undefined);
  });
});
it.each([
  "tag-9",
  "unknown URL tag",
])("Default archive exposes an active tag outside the collapsed list: %s", (selectedTag) => {
  const onTagClick = vi.fn();
  render(
    createElement(DefaultPosts, {
      posts: [],
      tags: Array.from({ length: 10 }, (_, index) => ({
        id: index,
        name: "tag-" + index,
        slug: "tag-" + index,
        postCount: 0,
      })),
      selectedTag,
      onTagClick,
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: vi.fn(),
    }),
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "search_filter_clear_tag " + selectedTag,
    }),
  );
  expect(onTagClick).toHaveBeenCalledWith(undefined);
});
it("default archive clears both filters with one navigation action", () => {
  const clear = vi.fn();
  const onTagClick = vi.fn();
  render(
    createElement(DefaultPosts, {
      posts: [],
      tags: [],
      selectedCategory: "C",
      selectedTag: "T",
      onCategoryClick: vi.fn(),
      onTagClick,
      onClearFilters: clear,
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: vi.fn(),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "posts_all" }));
  expect(clear).toHaveBeenCalledOnce();
  expect(onTagClick).not.toHaveBeenCalled();
});

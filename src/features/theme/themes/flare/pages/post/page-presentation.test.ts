// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomePageProps, PostPageProps } from "@/features/theme/contract/pages";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...props }: ComponentProps<"a"> & { to: string; params?: { slug: string } }) => createElement("a", { ...props, href: to.replace("$slug", params?.slug ?? "") }, children),
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => (args?: { page?: number; pages?: number }) => args?.page ? `${String(key)} ${args.page}/${args.pages}` : String(key) }) }));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
vi.mock("@/features/pageview/queries", () => ({ useViewCounts: () => ({ data: {}, isPending: false }) }));
vi.mock("@/features/auth/queries", () => ({ sessionQuery: {} }));
vi.mock("@/lib/auth/auth.client", () => ({ authClient: { useSession: () => ({ data: null }) } }));
vi.mock("@/features/posts/components/post-gate-shell", () => ({ PostGateShell: () => null }));
vi.mock("@/features/theme/reading-progress", () => ({ ReadingProgress: () => null }));
vi.mock("../../components/content/content-renderer", () => ({ ContentRenderer: () => createElement("p", null, "Article body") }));
vi.mock("../../components/comments/view/comment-section", () => ({ CommentSection: () => createElement("section", { "aria-label": "Comments" }) }));
vi.mock("../../components/post-cover", () => ({ PostCover: () => null }));
vi.mock("./components/post-navigation", () => ({ PostNavigation: () => null, PostNavigationSkeleton: () => null }));
vi.mock("./components/related-posts", () => ({ RelatedPosts: () => null, RelatedPostsSkeleton: () => null }));
vi.mock("./components/table-of-contents", () => ({ default: () => null }));
vi.mock("./components/toc-drawer", () => ({ TocDrawer: () => null }));

import { HomePage } from "../home/page";
import { PostPage } from "./page";

afterEach(cleanup);

const item: PostPageProps["post"] = {
  id: 1, title: "A useful post", slug: "useful", publishedAt: new Date("2026-01-01T12:00:00Z"), updatedAt: new Date("2026-01-02T12:00:00Z"),
  createdAt: new Date("2026-01-01T12:00:00Z"), publicContentRenderVersion: null, publicationGeneration: 1,
  status: "published", visibility: "public", passwordChannel: null, passwordHint: null, pinnedAt: null, skillId: null, authorId: "author",
  readTimeInMinutes: 3, author: "Author", category: { id: 1, name: "Category" }, tags: [{ id: 2, name: "Tag", createdAt: new Date("2026-01-01T12:00:00Z") }],
  contentJson: { type: "doc", content: [] }, toc: [], summary: "A summary",
};

describe("Flare post and home information density", () => {
  it("has one article title and no repeated taxonomy ahead of the content", () => {
    const { container } = render(createElement(PostPage, { post: item }));
    const header = container.querySelector("article header")!;
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(header.textContent).not.toContain("Category");
    expect(header.textContent).not.toContain("#Tag");
    expect(screen.getByText("Article body")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Comments" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "post_share" })).toBeTruthy();
  });

  it("omits a redundant latest-post heading/count while retaining cards and route pagination", () => {
    const onPageChange = vi.fn();
    const props: HomePageProps = { posts: [item], page: 1, pageSize: 10, total: 31, hasPrevPage: false, hasNextPage: true, onPageChange };
    const { container } = render(createElement(HomePage, props));
    expect(screen.queryByText("flare_home_latest_posts")).toBeNull();
    expect(container.querySelector(".flare-count")).toBeNull();
    expect(screen.getByRole("link", { name: /A useful post/ }).getAttribute("href")).toBe("/post/useful");
    expect(screen.getByText("Category")).toBeTruthy();
    expect(screen.getByText("#Tag")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "pagination_next" }));
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
    expect(screen.getByRole("navigation", { name: "pagination_page 1/4" })).toBeTruthy();
  });
});

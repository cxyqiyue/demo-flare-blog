// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ComponentType, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostsPageProps } from "@/features/theme/contract/pages";

const probe = vi.hoisted(() => ({
  load: vi.fn(),
  Page: undefined as ComponentType<PostsPageProps> | undefined,
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    fullPath: "/posts",
    useSearch: () => ({}),
  }),
  useNavigate: () => vi.fn(),
  useRouteContext: () => ({ siteConfig: { description: "Blog" } }),
}));
vi.mock("@theme", () => ({
  default: {
    config: { posts: { postsPerPage: 12 } },
    PostsPage: (props: PostsPageProps) =>
      probe.Page ? createElement(probe.Page, props) : null,
    PostsPageSkeleton: () => null,
  },
}));
vi.mock("@/features/posts/queries", () => ({
  postsInfiniteQueryOptions: (filters: object) => ({
    queryKey: ["posts-recovery", filters],
    initialPageParam: undefined,
    queryFn: ({ pageParam }: { pageParam?: number }) => probe.load(pageParam),
    getNextPageParam: (last: { nextCursor: number | null }) =>
      last.nextCursor ?? undefined,
  }),
}));
vi.mock("@/features/tags/queries", () => ({
  tagsQueryOptions: {
    queryKey: ["tags"],
    queryFn: async () => [],
    initialData: [],
    staleTime: Infinity,
  },
}));
vi.mock("@/features/categories/queries", () => ({
  categoriesQueryOptions: {
    queryKey: ["categories"],
    queryFn: async () => [],
    initialData: [],
    staleTime: Infinity,
  },
}));
vi.mock("@/features/config/queries", () => ({
  siteConfigQuery: {},
  siteDomainQuery: {},
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("./default/components/post-item", () => ({
  PostItem: ({ post }: { post: { title: string } }) =>
    createElement("article", null, post.title),
}));
vi.mock("./fuwari/components/archive/archive-panel", () => ({
  ArchivePanel: ({ posts }: { posts: { id: number; title: string }[] }) =>
    createElement(
      "div",
      null,
      posts.map((post) =>
        createElement("article", { key: post.id }, post.title),
      ),
    ),
}));

import { Route } from "@/routes/_public/posts";
import { PostsPage as DefaultPosts } from "./default/pages/posts/page";
import { PostsPage as FuwariPosts } from "./fuwari/pages/posts/page";

class ObserverProbe {
  static instances: ObserverProbe[] = [];
  active = false;
  constructor(private callback: IntersectionObserverCallback) {
    ObserverProbe.instances.push(this);
  }
  observe() {
    this.active = true;
  }
  disconnect() {
    this.active = false;
  }
  intersect() {
    this.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}
const clients: QueryClient[] = [];
beforeEach(() => {
  probe.load.mockReset();
  ObserverProbe.instances = [];
  vi.stubGlobal("IntersectionObserver", ObserverProbe);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
});

describe.each([
  ["Default", DefaultPosts],
  ["Fuwari", FuwariPosts],
] as const)("%s posts route with real QueryClient and observer", (_theme, Page) => {
  it("pauses a failing next page, retains posts and retries the same cursor manually", async () => {
    probe.Page = Page;
    probe.load
      .mockResolvedValueOnce({
        items: [{ id: 1, title: "Loaded post" }],
        nextCursor: 10,
      })
      .mockRejectedValueOnce(new Error("next page offline"))
      .mockResolvedValueOnce({
        items: [{ id: 2, title: "Recovered post" }],
        nextCursor: null,
      });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    clients.push(client);
    const Component = Route.options.component as ComponentType;
    render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          Suspense,
          { fallback: "Loading" },
          createElement(Component),
        ),
      ),
    );
    await screen.findByText("Loaded post");
    await waitFor(() =>
      expect(ObserverProbe.instances.some((observer) => observer.active)).toBe(
        true,
      ),
    );
    await act(async () => {
      ObserverProbe.instances.find((observer) => observer.active)?.intersect();
    });
    await screen.findByRole("alert");
    expect(screen.getByText("Loaded post")).toBeTruthy();
    expect(ObserverProbe.instances.every((observer) => !observer.active)).toBe(
      true,
    );
    // A callback already queued before disconnect must not restart failed pagination.
    await act(async () => {
      for (const observer of ObserverProbe.instances) observer.intersect();
    });
    expect(probe.load).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    await screen.findByText("Recovered post");
    expect(screen.getAllByText("Loaded post")).toHaveLength(1);
    expect(screen.getAllByText("Recovered post")).toHaveLength(1);
    expect(probe.load.mock.calls.map(([cursor]) => cursor)).toEqual([
      undefined,
      10,
      10,
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

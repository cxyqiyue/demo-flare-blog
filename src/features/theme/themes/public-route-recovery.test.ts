import { beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ total: 0 }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  redirect: (options: object) => ({ redirect: true, ...options }),
  useNavigate: vi.fn(),
}));
vi.mock("@theme", () => ({
  default: {
    config: { home: { postsPerPage: 5, paginatePinned: true } },
    HomePageSkeleton: () => null,
    MomentsPageSkeleton: () => null,
  },
}));
vi.mock("@/features/config/queries", () => ({
  siteDomainQuery: { kind: "domain" },
}));
vi.mock("@/features/posts/queries", () => ({
  publicPostsPageQuery: () => ({ kind: "posts" }),
}));
vi.mock("@/features/moments/queries", () => ({
  MOMENTS_KEYS: { publicPage: ["moments"] },
  publicMomentsPageQuery: () => ({ kind: "moments" }),
}));
vi.mock("@/features/auth/queries", () => ({ sessionQuery: {} }));
vi.mock("@/features/moments/api/moments.admin.api", () => ({
  createMomentFn: vi.fn(),
  deleteMomentFn: vi.fn(),
  updateMomentFn: vi.fn(),
}));
vi.mock("@/features/moments/api/moments.user.api", () => ({
  getMomentPageFn: vi.fn(),
  toggleMomentLikeFn: vi.fn(),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/seo", () => ({
  buildCanonicalUrl: () => "https://example.com/",
  canonicalLink: () => ({}),
}));

import { getMomentPageFn } from "@/features/moments/api/moments.user.api";
import { Route as HomeRoute } from "@/routes/_public/index";
import { Route as MomentsRoute } from "@/routes/_public/moments";

interface RouteSearch {
  page?: number;
  momentId?: number;
  highlightCommentId?: number;
  rootId?: number;
}
interface TestRouteOptions {
  validateSearch: { parse: (input: object) => RouteSearch };
  loaderDeps: (input: {
    search: RouteSearch;
  }) => RouteSearch & { page: number };
  loader: (input: {
    context: {
      queryClient: {
        ensureQueryData: (query: { kind: string }) => Promise<unknown>;
      };
    };
    deps: RouteSearch & { page: number };
  }) => Promise<unknown>;
}
function options(route: unknown) {
  return (route as { options: TestRouteOptions }).options;
}
beforeEach(() => {
  probe.total = 0;
});
describe.each([
  ["Home", HomeRoute, "/"],
  ["Moments", MomentsRoute, "/moments"],
] as const)("%s page recovery", (_name, Route, to) => {
  it("rejects nonpositive and fractional page inputs while allowing numeric URL values", () => {
    for (const page of [-1, 0, 1.5, "invalid"])
      expect(
        options(Route).validateSearch.parse({ page }).page,
      ).toBeUndefined();
    expect(options(Route).validateSearch.parse({ page: "2" }).page).toBe(2);
  });
  it.each([
    { total: 6, page: 999, expected: 2 },
    { total: 0, page: 999, expected: undefined },
  ])("redirects an out-of-range page to the last valid page: total=$total", async ({
    total,
    page,
    expected,
  }) => {
    probe.total = total;
    const queryClient = {
      ensureQueryData: async (query: { kind: string }) =>
        query.kind === "domain"
          ? "https://example.com"
          : { items: [], total: probe.total },
    };
    await expect(
      options(Route).loader({ context: { queryClient }, deps: { page } }),
    ).rejects.toMatchObject({
      redirect: true,
      to,
      search: { page: expected },
      replace: true,
    });
  });
});

describe("Moment comment notification route", () => {
  it("parses and carries the complete notification search into loader dependencies", () => {
    const route = options(MomentsRoute);
    const search = route.validateSearch.parse({
      momentId: "7",
      highlightCommentId: "20",
      rootId: "10",
    });
    expect(route.loaderDeps({ search })).toEqual({
      page: 1,
      momentId: 7,
      highlightCommentId: 20,
      rootId: 10,
    });
  });

  it.each([
    20,
    undefined,
  ])("keeps target, thread and anchor when locating a different page: highlight=%s", async (highlightCommentId) => {
    vi.mocked(getMomentPageFn).mockResolvedValueOnce(4);
    const queryClient = {
      ensureQueryData: vi.fn(async () => ({ items: [], total: 25 })),
    };
    await expect(
      options(MomentsRoute).loader({
        context: { queryClient },
        deps: { page: 1, momentId: 7, highlightCommentId, rootId: 10 },
      }),
    ).rejects.toEqual({
      redirect: true,
      to: "/moments",
      search: { page: 4, momentId: 7, highlightCommentId, rootId: 10 },
      hash: highlightCommentId ? `comment-${highlightCommentId}` : "moment-7",
    });
    expect(getMomentPageFn).toHaveBeenLastCalledWith({ data: { id: 7 } });
    expect(queryClient.ensureQueryData).not.toHaveBeenCalled();
  });

  it("loads an already matching page without redirecting away from its comment", async () => {
    vi.mocked(getMomentPageFn).mockResolvedValueOnce(4);
    const queryClient = {
      ensureQueryData: vi.fn(async () => ({ items: [], total: 25 })),
    };
    await expect(
      options(MomentsRoute).loader({
        context: { queryClient },
        deps: { page: 4, momentId: 7, highlightCommentId: 20, rootId: 10 },
      }),
    ).resolves.toMatchObject({ title: "moments_title" });
    expect(queryClient.ensureQueryData).toHaveBeenCalledOnce();
  });
});

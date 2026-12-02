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
import { type ComponentType, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MomentsPageProps } from "@/features/theme/contract/pages/moments";
import type { MomentLikeState, MomentsPageResponse } from "./moments.schema";

const fixtures = vi.hoisted(() => ({
  page: 1,
  actor: "alice" as string | null,
  read: vi.fn(),
  toggle: vi.fn(),
  publicRead: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    fullPath: "/_public/moments",
    useSearch: () => ({ page: fixtures.page }),
  }),
  useNavigate: () => fixtures.navigate,
  redirect: (options: unknown) => options,
}));
vi.mock("@/features/auth/queries", () => ({
  sessionQuery: {
    queryKey: ["test-session"],
    queryFn: async () => null,
    staleTime: Infinity,
  },
}));
vi.mock("@/features/moments/api/moments.user.api", () => ({
  getMomentLikeStateFn: fixtures.read,
  toggleMomentLikeFn: fixtures.toggle,
  getPublicMomentsPageFn: fixtures.publicRead,
  getMomentPageFn: vi.fn(),
}));
vi.mock("@/features/moments/api/moments.admin.api", () => ({
  createMomentFn: vi.fn(),
  updateMomentFn: vi.fn(),
  deleteMomentFn: vi.fn(),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@theme", () => ({
  default: {
    MomentsPageSkeleton: () => null,
    MomentsPage: ({ moments, onToggleLike }: MomentsPageProps) =>
      createElement(
        "main",
        null,
        moments.map((moment) =>
          createElement(
            "button",
            {
              key: moment.id,
              type: "button",
              "aria-label": `Toggle ${moment.id}`,
              "aria-pressed": moment.isLiked,
              onClick: () => {
                void onToggleLike(moment.id);
              },
            },
            String(moment.likeCount),
          ),
        ),
      ),
  },
}));

import { Route } from "@/routes/_public/moments";
import {
  MOMENTS_KEYS,
  momentLikeStateQuery,
  publicMomentsPageQuery,
} from "./queries";

let client: QueryClient;
let alice: Set<number>;
let bob: Set<number>;
let counts: Record<number, number>;
const Component = Route.options.component as ComponentType;
function page(offset: number, ids: number[]): MomentsPageResponse {
  return {
    items: ids.map((id) => ({
      id,
      content: null,
      images: [],
      videoUrl: null,
      authorUserId: null,
      author: null,
      createdAt: new Date("2026-12-01"),
      updatedAt: new Date("2026-12-01"),
      likeCount: 1,
      commentCount: 0,
      isLiked: false,
    })),
    total: 10,
    offset,
    limit: 5,
    hasPrevPage: offset > 0,
    hasNextPage: offset === 0,
  };
}
function app() {
  return createElement(
    QueryClientProvider,
    { client },
    createElement(Component),
  );
}
function session(actor: string | null) {
  fixtures.actor = actor;
  client.setQueryData(
    ["test-session"],
    actor ? { user: { id: actor, role: "user" } } : null,
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function liked(id: number) {
  return screen
    .getByRole("button", { name: `Toggle ${id}` })
    .getAttribute("aria-pressed");
}
function snapshot() {
  return structuredClone(
    client.getQueriesData({ queryKey: MOMENTS_KEYS.publicPage }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.read.mockReset();
  fixtures.toggle.mockReset();
  fixtures.page = 1;
  alice = new Set([1, 3]);
  bob = new Set([2]);
  counts = { 1: 1, 2: 1, 3: 1, 4: 0 };
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(
    publicMomentsPageQuery({ offset: 0, limit: 5 }).queryKey,
    page(0, [1, 2]),
  );
  client.setQueryData(
    publicMomentsPageQuery({ offset: 5, limit: 5 }).queryKey,
    page(5, [3, 4]),
  );
  session("alice");
  fixtures.read.mockImplementation(
    async ({ data }: { data: { momentIds: number[] } }) => ({
      likedIds: data.momentIds.filter((id) =>
        (fixtures.actor === "alice" ? alice : bob).has(id),
      ),
      likeCounts: Object.fromEntries(
        data.momentIds.map((id) => [id, counts[id] ?? 0]),
      ),
    }),
  );
  fixtures.toggle.mockImplementation(
    async ({ data }: { data: { momentId: number } }) => {
      const ids = fixtures.actor === "alice" ? alice : bob;
      const liked = !ids.has(data.momentId);
      if (liked) ids.add(data.momentId);
      else ids.delete(data.momentId);
      counts[data.momentId] += liked ? 1 : -1;
      return { error: null, data: { liked, likeCount: counts[data.momentId] } };
    },
  );
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("actual Moments route personalizes outside the public page cache", () => {
  it("loads an already-liked first page, isolates another user and makes no anonymous private request", async () => {
    const before = snapshot();
    const view = render(app());
    // Inspect both the fixture response and real QueryClient before the DOM.
    // The first cold jsdom mount exceeded waitFor's default 1s under the
    // serialized root run; keep all expected user-state assertions intact.
    await waitFor(
      () =>
        expect(fixtures.read).toHaveBeenCalledWith({
          data: { momentIds: [1, 2] },
        }),
      { timeout: 5000 },
    );
    const expected = { likedIds: [1], likeCounts: { 1: 1, 2: 1 } };
    await expect(fixtures.read.mock.results[0].value).resolves.toEqual(
      expected,
    );
    await waitFor(
      () =>
        expect(
          client.getQueryData(momentLikeStateQuery("alice", [1, 2]).queryKey),
        ).toEqual(expected),
      { timeout: 5000 },
    );
    await waitFor(() => expect(liked(1)).toBe("true"), { timeout: 5000 });
    expect(liked(2)).toBe("false");
    expect(fixtures.read).toHaveBeenCalledWith({ data: { momentIds: [1, 2] } });
    await act(async () => session("bob"));
    await waitFor(() => expect(liked(2)).toBe("true"));
    expect(liked(1)).toBe("false");
    const reads = fixtures.read.mock.calls.length;
    await act(async () => session(null));
    view.rerender(app());
    expect(liked(1)).toBe("false");
    expect(liked(2)).toBe("false");
    expect(fixtures.read).toHaveBeenCalledTimes(reads);
    expect(snapshot()).toEqual(before);
  });

  it("keys by user and normalized page IDs and never sends client identity to the server", () => {
    const a = momentLikeStateQuery("alice", [2, 1, 2]);
    expect(a.queryKey).toEqual([
      ...MOMENTS_KEYS.userLikeState,
      "alice",
      [1, 2],
    ]);
    expect(momentLikeStateQuery("bob", [1, 2]).queryKey).not.toEqual(
      a.queryKey,
    );
    expect(momentLikeStateQuery(null, [1]).enabled).toBe(false);
    expect(momentLikeStateQuery("alice", []).enabled).toBe(false);
  });

  it("does not merge a delayed previous-user response into the current user", async () => {
    const pending = deferred<MomentLikeState>();
    fixtures.read.mockImplementationOnce(() => pending.promise);
    render(app());
    await waitFor(() => expect(fixtures.read).toHaveBeenCalledOnce());
    await act(async () => session("bob"));
    await waitFor(() => expect(liked(2)).toBe("true"));
    await act(async () =>
      pending.resolve({ likedIds: [1], likeCounts: { 1: 1, 2: 1 } }),
    );
    expect(liked(1)).toBe("false");
    expect(liked(2)).toBe("true");
  });

  it("loads the next page and revisits with the correct current-user IDs", async () => {
    const before = snapshot();
    const view = render(app());
    await waitFor(() => expect(liked(1)).toBe("true"));
    fixtures.page = 2;
    view.rerender(app());
    await waitFor(() => expect(liked(3)).toBe("true"));
    expect(liked(4)).toBe("false");
    fixtures.page = 1;
    view.rerender(app());
    await waitFor(() => expect(liked(1)).toBe("true"));
    expect(liked(2)).toBe("false");
    expect(fixtures.read).toHaveBeenCalledWith({ data: { momentIds: [3, 4] } });
    expect(snapshot()).toEqual(before);
  });

  it("updates toggled icon/count privately and keeps them correct after a page round trip", async () => {
    const before = snapshot();
    const view = render(app());
    await waitFor(() => expect(liked(1)).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Toggle 1" }));
    await waitFor(() => expect(liked(1)).toBe("false"));
    expect(screen.getByRole("button", { name: "Toggle 1" }).textContent).toBe(
      "0",
    );
    fireEvent.click(screen.getByRole("button", { name: "Toggle 2" }));
    await waitFor(() => expect(liked(2)).toBe("true"));
    expect(screen.getByRole("button", { name: "Toggle 2" }).textContent).toBe(
      "2",
    );
    fixtures.page = 2;
    view.rerender(app());
    await waitFor(() => expect(liked(3)).toBe("true"));
    fixtures.page = 1;
    view.rerender(app());
    await waitFor(() => expect(liked(2)).toBe("true"));
    expect(liked(1)).toBe("false");
    expect(screen.getByRole("button", { name: "Toggle 1" }).textContent).toBe(
      "0",
    );
    expect(snapshot()).toEqual(before);
  });

  it("commits a late toggle only to its captured user's page", async () => {
    const pending = deferred<{
      error: null;
      data: { liked: boolean; likeCount: number };
    }>();
    fixtures.toggle.mockImplementationOnce(() => pending.promise);
    const before = snapshot();
    render(app());
    await waitFor(() => expect(liked(1)).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Toggle 1" }));
    await act(async () => session("bob"));
    await waitFor(() => expect(liked(2)).toBe("true"));
    await act(async () =>
      pending.resolve({ error: null, data: { liked: false, likeCount: 0 } }),
    );
    expect(liked(1)).toBe("false");
    expect(liked(2)).toBe("true");
    expect(screen.getByRole("button", { name: "Toggle 1" }).textContent).toBe(
      "1",
    );
    expect(snapshot()).toEqual(before);
  });
  it("does not toggle the wrong apparent state while the initial personal read is pending", async () => {
    const pending = deferred<MomentLikeState>();
    fixtures.read.mockImplementationOnce(() => pending.promise);
    render(app());
    await waitFor(() => expect(fixtures.read).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Toggle 1" }));
    expect(fixtures.toggle).not.toHaveBeenCalled();
    await act(async () =>
      pending.resolve({ likedIds: [1], likeCounts: { 1: 1, 2: 1 } }),
    );
    await waitFor(() => expect(liked(1)).toBe("true"));
  });

  it("preserves state and both caches after a rejected toggle", async () => {
    render(app());
    await waitFor(() => expect(liked(1)).toBe("true"));
    const before = snapshot();
    fixtures.toggle.mockResolvedValueOnce({
      error: { reason: "NOT_FOUND" },
      data: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Toggle 1" }));
    await waitFor(() => expect(fixtures.toggle).toHaveBeenCalledOnce());
    expect(liked(1)).toBe("true");
    expect(snapshot()).toEqual(before);
  });
});

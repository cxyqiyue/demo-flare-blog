// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MomentsPageProps } from "@/features/theme/contract/pages/moments";
import type { MomentsPageResponse } from "./moments.schema";

vi.setConfig({ testTimeout: 15_000 });

const fixtures = vi.hoisted(() => ({
  page: 2,
  total: 10,
  deleteMoment: vi.fn(),
  publicRead: vi.fn(),
  navigate: vi.fn(),
  onDelete: undefined as MomentsPageProps["onDeleteMoment"] | undefined,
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
  getPublicMomentsPageFn: fixtures.publicRead,
  getMomentLikeStateFn: async () => ({ likedIds: [], likeCounts: {} }),
  toggleMomentLikeFn: vi.fn(),
  getMomentPageFn: vi.fn(),
}));
vi.mock("@/features/moments/api/moments.admin.api", () => ({
  deleteMomentFn: fixtures.deleteMoment,
  createMomentFn: vi.fn(),
  updateMomentFn: vi.fn(),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@theme", () => ({
  default: {
    MomentsPageSkeleton: () => null,
    MomentsPage: (props: MomentsPageProps) => {
      fixtures.onDelete = props.onDeleteMoment;
      return createElement(
        "main",
        null,
        props.moments.map((moment) =>
          createElement(
            "button",
            {
              key: moment.id,
              type: "button",
              "aria-label": `Delete ${moment.id}`,
              onClick: () =>
                void props.onDeleteMoment(moment.id, "confirmation-token"),
            },
            String(moment.id),
          ),
        ),
      );
    },
  },
}));

import { Route } from "@/routes/_public/moments";
import { publicMomentsPageQuery } from "./queries";

let client: QueryClient;
const Component = Route.options.component as React.ComponentType;

function page(offset: number): MomentsPageResponse {
  const ids =
    offset >= fixtures.total
      ? []
      : Array.from(
          { length: Math.min(2, fixtures.total - offset) },
          (_, i) => offset + i + 1,
        );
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
      likeCount: 0,
      commentCount: 0,
      isLiked: false,
    })),
    total: fixtures.total,
    offset,
    limit: 5,
    hasPrevPage: offset > 0,
    hasNextPage: offset + 5 < fixtures.total,
  };
}
function app() {
  return createElement(
    QueryClientProvider,
    { client },
    createElement(Component),
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  fixtures.page = 2;
  fixtures.total = 10;
  fixtures.onDelete = undefined;
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(["test-session"], {
    user: { id: "admin", role: "admin" },
  });
  fixtures.publicRead.mockImplementation(
    async ({ data }: { data: { offset: number } }) => page(data.offset),
  );
  await client.prefetchQuery(publicMomentsPageQuery({ offset: 0, limit: 5 }));
  await client.prefetchQuery(publicMomentsPageQuery({ offset: 5, limit: 5 }));

  fixtures.deleteMoment.mockResolvedValue({
    error: null,
    data: { success: true },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("actual Moments route deletion", () => {
  it("refetches every public page and navigates back when deletion removes the last page", async () => {
    render(app());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete 6" })).toBeTruthy(),
    );
    fixtures.total = 5;
    fireEvent.click(screen.getByRole("button", { name: "Delete 6" }));
    await waitFor(() =>
      expect(fixtures.deleteMoment).toHaveBeenCalledWith({
        data: { id: 6, saveToken: "confirmation-token" },
      }),
    );
    await waitFor(() =>
      expect(fixtures.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ replace: true }),
      ),
    );
    expect(fixtures.publicRead).toHaveBeenCalledWith({
      data: { offset: 0, limit: 5 },
    });
    expect(fixtures.publicRead).toHaveBeenCalledWith({
      data: { offset: 5, limit: 5 },
    });
    expect(
      client.getQueryData(
        publicMomentsPageQuery({ offset: 0, limit: 5 }).queryKey,
      ),
    ).toMatchObject({ total: 5 });
    expect(
      client.getQueryData(
        publicMomentsPageQuery({ offset: 5, limit: 5 }).queryKey,
      ),
    ).toMatchObject({ total: 5, items: [] });
  });
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavigationPublicData } from "@/features/navigation/navigation.schema";

const probe = vi.hoisted(() => ({
  session: {
    data: { user: { id: "admin-a", role: "admin" } } as {
      user: { id: string; role: string };
    } | null,
    isPending: false,
  },
  publicData: vi.fn(),
  adminData: vi.fn(),
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: { useSession: () => probe.session },
}));
vi.mock("@/features/auth/queries", () => ({
  sessionQuery: { queryKey: ["session"], queryFn: async () => null },
}));
vi.mock("@/features/navigation/queries", () => ({
  navigationPublicDataQuery: (viewer: string | null) => ({
    queryKey: ["navigation", "public", viewer],
    queryFn: probe.publicData,
    staleTime: Infinity,
  }),
  navigationAdminDataQuery: (viewer: string | null) => ({
    queryKey: ["navigation", "admin", viewer],
    queryFn: probe.adminData,
    staleTime: Infinity,
  }),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options }),
  Link: ({ children, to }: { children: ReactNode; to: string }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("@/features/navigation/hooks/use-grid-pagination", () => ({
  useGridPagination: () => ({ containerRef: () => {}, pageSize: 20 }),
}));
vi.mock("@/features/navigation/components/favicon", () => ({
  getHostname: () => "example.test",
  useFaviconSource: () => ({ hasIcon: false }),
}));
vi.mock("@theme", async () => ({
  default: {
    NavigationPage: (
      await import("@/features/theme/themes/default/pages/navigation/page")
    ).NavigationPage,
    NavigationPageSkeleton: () =>
      createElement(
        "p",
        { "data-testid": "navigation-skeleton" },
        "loading skeleton",
      ),
  },
}));

import { NavigationPage } from "@/routes/_public/navigation";

const engines: NavigationPublicData["engines"] = [
  {
    id: 1,
    name: "Public engine",
    domain: "search.test",
    iconUrl: null,
    urlTemplate: "https://search.test/?q={query}",
    isDefault: true,
    enabled: true,
    sortOrder: 0,
  },
];
const adminData: NavigationPublicData = {
  engines,
  folders: [],
  bookmarks: [
    {
      id: 5,
      folderId: null,
      name: "Private bookmark",
      url: "https://example.test/private",
      sortOrder: 0,
    },
  ],
};
function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const tree = () =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(NavigationPage),
    );
  const view = render(tree());
  return { client, rerender: () => view.rerender(tree()) };
}
beforeEach(() => {
  probe.session = {
    data: { user: { id: "admin-a", role: "admin" } },
    isPending: false,
  };
  probe.publicData.mockReset().mockResolvedValue({ engines });
  probe.adminData.mockReset().mockResolvedValue(adminData);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("navigation route query recovery", () => {
  it("keeps public engines on bookmark failure and recovers through its own retry", async () => {
    probe.adminData.mockRejectedValueOnce(new Error("synthetic"));
    renderPage();
    const error = await screen.findByRole("alert", {
      name: "navigation_bookmarks",
    });
    expect(screen.getByRole("button", { name: /Public engine/ })).toBeDefined();
    expect(screen.queryByTitle("Private bookmark")).toBeNull();
    expect(screen.queryByText("navigation_no_bookmarks")).toBeNull();
    fireEvent.click(within(error).getByRole("button", { name: "error_retry" }));
    expect(
      await screen.findByRole("link", { name: /Private bookmark/ }),
    ).toBeDefined();
    expect(
      screen.queryByRole("alert", { name: "navigation_bookmarks" }),
    ).toBeNull();
    expect(probe.publicData).toHaveBeenCalledOnce();
    expect(probe.adminData).toHaveBeenCalledTimes(2);
  });

  it("shows a retryable public error for a new viewer rather than an endless skeleton", async () => {
    probe.session.data = null;
    probe.publicData.mockRejectedValueOnce(new Error("synthetic"));
    renderPage();
    const error = await screen.findByRole("alert", {
      name: "navigation_title",
    });
    expect(screen.queryByTestId("navigation-skeleton")).toBeNull();
    expect(screen.queryByText("navigation_no_engines")).toBeNull();
    fireEvent.click(within(error).getByRole("button", { name: "error_retry" }));
    expect(
      await screen.findByRole("button", { name: /Public engine/ }),
    ).toBeDefined();
    expect(probe.adminData).not.toHaveBeenCalled();
  });

  it("retains current-viewer cached bookmarks and engines on refresh failures", async () => {
    const { client } = renderPage();
    expect(
      await screen.findByRole("link", { name: /Private bookmark/ }),
    ).toBeDefined();
    probe.publicData.mockRejectedValue(new Error("synthetic refresh"));
    probe.adminData.mockRejectedValue(new Error("synthetic refresh"));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["navigation"] });
    });
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(
      screen.getByRole("link", { name: /Private bookmark/ }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: /Public engine/ })).toBeDefined();
  });

  it("drops the previous viewer's bookmarks during session loading and after a new-viewer error", async () => {
    const view = renderPage();
    expect(
      await screen.findByRole("link", { name: /Private bookmark/ }),
    ).toBeDefined();
    probe.session = { data: null, isPending: true };
    view.rerender();
    expect(screen.queryByRole("link", { name: /Private bookmark/ })).toBeNull();
    expect(screen.getByTestId("navigation-skeleton")).toBeDefined();
    probe.publicData.mockRejectedValue(new Error("new viewer"));
    probe.session = {
      data: { user: { id: "user-b", role: "user" } },
      isPending: false,
    };
    view.rerender();
    await screen.findByRole("alert", { name: "navigation_title" });
    expect(screen.queryByRole("link", { name: /Private bookmark/ })).toBeNull();
    expect(probe.adminData).toHaveBeenCalledOnce();
  });
});

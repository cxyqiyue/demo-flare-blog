// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { type ComponentType, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  name: "flare",
  search: {
    status: "pending",
    userName: "Alice" as string | undefined,
    page: 2,
  },
  navigate: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => probe.search,
    useNavigate: () => probe.navigate,
  }),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return probe.name === "flare";
  },
  get isFuwari() {
    return probe.name === "fuwari";
  },
}));
vi.mock("@/lib/auth/route-guards", () => ({ requireSuperAdminRoute: vi.fn() }));
vi.mock(
  "@/features/comments/components/admin/comment-moderation-table",
  () => ({
    CommentModerationTable: ({
      userName,
      page,
    }: {
      userName?: string;
      page: number;
    }) => createElement("p", null, userName + ":" + page),
  }),
);
vi.mock("@/features/theme/themes/flare/components/admin/page", () => ({
  FlareAdminHeader: ({ actions }: { actions?: ReactNode }) =>
    createElement("header", null, actions),
  FlareAdminPanel: ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { Route } from "@/routes/admin/comments";

const Page = Route.options.component as ComponentType;
beforeEach(() => {
  vi.useFakeTimers();
  probe.navigate.mockReset();
  probe.search = { status: "pending", userName: "Alice", page: 2 };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each([
  "default",
  "flare",
  "fuwari",
])("%s comment search URL synchronization", (name) => {
  it("restores history without navigating the stale input back", async () => {
    probe.name = name;
    const view = render(createElement(Page));
    probe.search = { status: "published", userName: "Bob", page: 4 };
    view.rerender(createElement(Page));
    expect(
      (
        screen.getByRole(
          probe.name === "flare" ? "searchbox" : "textbox",
        ) as HTMLInputElement
      ).value,
    ).toBe("Bob");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(probe.navigate).not.toHaveBeenCalled();
    probe.search = { status: "pending", userName: "Alice", page: 2 };
    view.rerender(createElement(Page));
    expect(
      (
        screen.getByRole(
          probe.name === "flare" ? "searchbox" : "textbox",
        ) as HTMLInputElement
      ).value,
    ).toBe("Alice");
    expect(screen.getByText("Alice:2")).not.toBeNull();
  });

  it("cancels local typing on an external URL change", async () => {
    probe.name = name;
    const view = render(createElement(Page));
    fireEvent.change(
      screen.getByRole(probe.name === "flare" ? "searchbox" : "textbox"),
      {
        target: { value: "Pending local text" },
      },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    probe.search = { status: "published", userName: "History", page: 3 };
    view.rerender(createElement(Page));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(probe.navigate).not.toHaveBeenCalled();
    expect(
      (
        screen.getByRole(
          probe.name === "flare" ? "searchbox" : "textbox",
        ) as HTMLInputElement
      ).value,
    ).toBe("History");
  });

  it("commits only local edits and resets page while retaining other filters", async () => {
    probe.name = name;
    render(createElement(Page));
    fireEvent.change(
      screen.getByRole(probe.name === "flare" ? "searchbox" : "textbox"),
      { target: { value: "New" } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(probe.navigate).toHaveBeenCalledOnce();
    const options = probe.navigate.mock.calls[0][0];
    expect(options.search(probe.search)).toEqual({
      status: "pending",
      userName: "New",
      page: 1,
    });
  });
});

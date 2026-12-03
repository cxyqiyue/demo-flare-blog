// @vitest-environment jsdom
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

const mocks = vi.hoisted(() => ({ logout: vi.fn() }));
vi.mock("@/features/auth/hooks/use-logout", () => ({
  useLogout: () => ({ logout: mocks.logout }),
}));
vi.mock("@/features/auth/queries", () => ({ sessionQuery: {} }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: {
      user: { id: "admin", name: "Admin", role: "admin", isSuperAdmin: true },
    },
  }),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: true }));
vi.mock("@/components/common/theme-toggle", () => ({
  ThemeToggle: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({
    children,
    to,
    onClick,
    className,
  }: {
    children: ReactNode;
    to: string;
    onClick?: () => void;
    className?: string;
  }) => createElement("a", { href: to, onClick, className }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { SideBar } from "./side-bar";

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => mocks.logout.mockReset());
afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

describe("Fuwari SideBar logout through the real confirmation modal", () => {
  it("opens locally, prevents duplicate/dismissal while busy, unlocks after rejection and retries successfully", async () => {
    const first = deferred();
    const retry = deferred();
    mocks.logout
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(retry.promise);
    render(
      createElement(SideBar, {
        isMobileSidebarOpen: false,
        closeMobileSidebar: vi.fn(),
      }),
    );
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    const trigger = screen.getByRole("button", {
      name: "admin_sidebar_logout",
    });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "admin_sidebar_logout_title",
    });
    expect(document.activeElement).toBe(dialog);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "admin_sidebar_logout_confirm",
      }),
    );
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    for (const button of within(dialog).getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
    }
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    await act(async () => {
      first.reject(new Error("offline"));
      await first.promise.catch(() => {});
    });
    await waitFor(() => expect(dialog.getAttribute("aria-busy")).toBe("false"));
    const confirm = within(dialog).getByRole("button", {
      name: "admin_sidebar_logout_confirm",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(mocks.logout).toHaveBeenCalledTimes(2);
    await act(async () => {
      retry.resolve();
      await retry.promise;
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull(),
    );
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(trigger);
  });

  it("supports cancel and can reopen a fresh confirmation", () => {
    render(
      createElement(SideBar, {
        isMobileSidebarOpen: false,
        closeMobileSidebar: vi.fn(),
      }),
    );
    const trigger = screen.getByRole("button", {
      name: "admin_sidebar_logout",
    });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "common_cancel" }));
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    fireEvent.click(trigger);
    expect(
      screen.getByRole("dialog", { name: "admin_sidebar_logout_title" }),
    ).toBeTruthy();
    expect(mocks.logout).not.toHaveBeenCalled();
  });
});

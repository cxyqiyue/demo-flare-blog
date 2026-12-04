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
import { createElement, type ReactNode, useCallback, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  theme: "fuwari",
  isSuperAdmin: true,
}));
vi.mock("@/features/auth/hooks/use-logout", () => ({
  useLogout: () => ({ logout: mocks.logout }),
}));
vi.mock("@/features/auth/queries", () => ({ sessionQuery: {} }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: {
      user: {
        id: "admin",
        name: "Admin",
        role: "admin",
        isSuperAdmin: mocks.isSuperAdmin,
      },
    },
  }),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return mocks.theme === "flare";
  },
  get isFuwari() {
    return mocks.theme === "fuwari";
  },
}));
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

beforeEach(() => {
  mocks.logout.mockReset();
  mocks.theme = "fuwari";
  mocks.isSuperAdmin = true;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
      this.querySelector<HTMLElement>("a, button")?.focus();
    }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    }),
  });
});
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

function FlareHarness() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return createElement(
    "div",
    null,
    createElement(
      "button",
      { onClick: () => setOpen(true) },
      "open navigation",
    ),
    createElement(SideBar, {
      isMobileSidebarOpen: open,
      closeMobileSidebar: close,
    }),
  );
}

describe("Flare sidebar mobile and desktop boundaries", () => {
  it("uses a modal drawer, closes on Escape/navigation/backdrop, restores focus and retains the desktop rail", () => {
    mocks.theme = "flare";
    const { container } = render(createElement(FlareHarness));
    const opener = screen.getByRole("button", { name: "open navigation" });
    const drawer = container.querySelector("dialog") as HTMLDialogElement;
    expect(container.querySelector("aside")).toBeTruthy();
    expect(drawer.open).toBe(false);
    opener.focus();
    fireEvent.click(opener);
    expect(drawer.open).toBe(true);
    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledOnce();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent(drawer, new Event("cancel", { bubbles: true }));
    expect(drawer.open).toBe(false);
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    fireEvent.click(
      within(drawer).getByRole("link", { name: "admin_sidebar_posts" }),
    );
    expect(drawer.open).toBe(false);
    fireEvent.click(opener);
    fireEvent.click(drawer);
    expect(drawer.open).toBe(false);
  });

  it("filters super-admin links in both navigation copies and keeps connections available", () => {
    mocks.theme = "flare";
    mocks.isSuperAdmin = false;
    const { container, rerender } = render(createElement(FlareHarness));
    expect(
      container.querySelectorAll('a[href="/admin/connections"]'),
    ).toHaveLength(2);
    expect(container.querySelector('a[href="/admin/settings"]')).toBeNull();
    expect(container.querySelector('a[href="/admin/users"]')).toBeNull();
    expect(
      container.querySelector('a[href="/admin/announcements"]'),
    ).toBeNull();
    expect(container.querySelector('a[href="/admin/posts"]')).toBeTruthy();
    mocks.isSuperAdmin = true;
    rerender(createElement(FlareHarness));
    expect(
      container.querySelectorAll('a[href="/admin/settings"]'),
    ).toHaveLength(2);
    expect(container.querySelectorAll('a[href="/admin/users"]')).toHaveLength(
      2,
    );
  });

  it("leaves the native modal before presenting logout confirmation and permits retry after rejection", async () => {
    mocks.theme = "flare";
    const first = deferred();
    mocks.logout
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(undefined);
    const { container } = render(createElement(FlareHarness));
    fireEvent.click(screen.getByRole("button", { name: "open navigation" }));
    const drawer = container.querySelector("dialog") as HTMLDialogElement;
    fireEvent.click(within(drawer).getByTitle("admin_sidebar_logout"));
    expect(drawer.open).toBe(false);
    const confirmDialog = screen.getByRole("dialog", {
      name: "admin_sidebar_logout_title",
    });
    expect(document.activeElement).toBe(confirmDialog);
    fireEvent.click(
      within(confirmDialog).getByRole("button", {
        name: "admin_sidebar_logout_confirm",
      }),
    );
    expect(mocks.logout).toHaveBeenCalledOnce();
    expect(confirmDialog.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      first.reject(new Error("offline"));
      await first.promise.catch(() => {});
    });
    expect(confirmDialog.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(
      within(confirmDialog).getByRole("button", {
        name: "admin_sidebar_logout_confirm",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "admin_sidebar_logout_title" }),
      ).toBeNull(),
    );
    expect(mocks.logout).toHaveBeenCalledTimes(2);
    expect(document.body.style.overflow).toBe("");
  });
});

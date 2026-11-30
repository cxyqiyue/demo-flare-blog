// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  useRouteContext: () => ({ siteConfig: { theme: { default: { navBarName: "Test" } } } }),
  Link: ({ children, to, onClick }: { children: ReactNode | ((state: { isActive: boolean }) => ReactNode); to: string; onClick: () => void }) => createElement("a", { href: to, onClick }, typeof children === "function" ? children({ isActive: false }) : children),
}));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
import { MobileMenu } from "./mobile-menu";
afterEach(() => { cleanup(); document.body.replaceChildren(); document.body.style.overflow = ""; });
describe("default mobile menu keyboard lifecycle", () => {
  it("hides closed controls and restores focus after trapping open-menu keyboard focus", () => {
    const trigger = document.createElement("button"); document.body.appendChild(trigger); trigger.focus(); const onClose = vi.fn();
    const props = { navOptions: [], isOpen: false, onClose, logout: async () => {} };
    const view = render(createElement(MobileMenu, props));
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(createElement(MobileMenu, { ...props, isOpen: true }));
    const close = screen.getByRole("button", { name: "common_close" }); const login = screen.getByRole("link", { name: /nav_login/ });
    expect(document.activeElement).toBe(close); expect(document.body.style.overflow).toBe("hidden");
    login.focus(); fireEvent.keyDown(login, { key: "Tab" }); expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(login);
    fireEvent.keyDown(login, { key: "Escape" }); expect(onClose).toHaveBeenCalledOnce();
    view.rerender(createElement(MobileMenu, props)); expect(document.activeElement).toBe(trigger); expect(document.body.style.overflow).toBe("");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

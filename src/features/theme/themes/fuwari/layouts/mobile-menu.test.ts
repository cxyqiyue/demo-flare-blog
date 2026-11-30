// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    onClick,
  }: {
    children: ReactNode;
    to: string;
    onClick: () => void;
  }) => createElement("a", { href: to, onClick }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { MobileMenu } from "./mobile-menu";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});
const props = () => ({
  navOptions: [{ id: "home", to: "/" as const, label: "Home" }],
  isOpen: false,
  onClose: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
});
describe("Fuwari mobile menu lifecycle", () => {
  it("removes closed navigation controls from the DOM", () => {
    render(createElement(MobileMenu, props()));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("link", { hidden: true })).toBeNull();
  });
  it("traps Tab, closes on Escape, and restores focus and scroll on close", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const p = props();
    const view = render(createElement(MobileMenu, { ...p, isOpen: true }));
    const dialog = screen.getByRole("dialog", { name: "common_open_menu" });
    expect(document.activeElement).toBe(dialog);
    expect(document.body.style.overflow).toBe("hidden");
    const controls = within(dialog).getAllByRole("link");
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(controls[0]);
    controls.at(-1)!.focus();
    fireEvent.keyDown(controls.at(-1)!, { key: "Tab" });
    expect(document.activeElement).toBe(controls[0]);
    fireEvent.keyDown(controls[0], { key: "Escape" });
    expect(p.onClose).toHaveBeenCalledOnce();
    view.rerender(createElement(MobileMenu, p));
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("dismisses on backdrop and navigation actions", () => {
    const p = props();
    render(createElement(MobileMenu, { ...p, isOpen: true }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(dialog.previousElementSibling!);
    fireEvent.click(screen.getByRole("link", { name: "Home" }));
    expect(p.onClose).toHaveBeenCalledTimes(2);
  });
});

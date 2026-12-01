// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-router", () => ({ ClientOnly: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
vi.mock("@/features/theme/themes/default/pages/post/components/table-of-contents", () => ({ default: () => createElement("a", { href: "#heading" }, "Heading") }));
vi.mock("@/features/theme/themes/fuwari/pages/post/components/table-of-contents", () => ({ default: () => createElement("a", { href: "#heading" }, "Heading") }));
import DefaultInsert from "@/features/theme/themes/default/components/comments/editor/comment-insert-modal";
import { FuwariInsertModal } from "@/features/theme/themes/fuwari/components/comments/editor/comment-insert-modal";
import { TocDrawer as DefaultToc } from "@/features/theme/themes/default/pages/post/components/toc-drawer";
import { TocDrawer as FuwariToc } from "@/features/theme/themes/fuwari/pages/post/components/toc-drawer";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.replaceChildren(); document.body.style.overflow = ""; });
describe.each([{ name: "default", Component: DefaultInsert }, { name: "fuwari", Component: FuwariInsertModal }])("$name insert dialog", ({ Component }) => {
  it("labels the input, traps keyboard focus and removes closed controls", () => {
    const trigger = document.createElement("button"); document.body.appendChild(trigger); trigger.focus(); const onClose = vi.fn(); const onSubmit = vi.fn();
    const props = { type: "LINK" as const, initialUrl: "https://example.com", onClose, onSubmit };
    const view = render(createElement(Component, props));
    const dialog = screen.getByRole("dialog", { name: "comments_editor_modal_link_title" });
    expect(screen.getByLabelText("comments_editor_modal_link_label")).toBe(document.activeElement);
    const buttons = within(dialog).getAllByRole("button"); const close = buttons[0]; const confirm = buttons[buttons.length - 1];
    confirm.focus(); fireEvent.keyDown(confirm, { key: "Tab" }); expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Escape" }); expect(onClose).toHaveBeenCalledOnce();
    view.rerender(createElement(Component, { ...props, type: null })); expect(screen.queryByRole("dialog")).toBeNull(); expect(document.activeElement).toBe(trigger);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
describe.each([{ name: "default", Component: DefaultToc, breakpoint: 1280 }, { name: "fuwari", Component: FuwariToc, breakpoint: 1536 }])("$name TOC drawer", ({ Component, breakpoint }) => {
  it("releases scrolling and keyboard capture when resizing into the desktop layout", () => {
    vi.stubGlobal("innerWidth", 375);
    document.body.style.overflow = "scroll";
    render(createElement(Component, { headers: [{ id: "heading", text: "Heading", level: 2 }] }));
    const trigger = screen.getByRole("button", { name: "post_toc" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    vi.stubGlobal("innerWidth", breakpoint - 1);
    fireEvent(window, new Event("resize"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    vi.stubGlobal("innerWidth", breakpoint);
    fireEvent(window, new Event("resize"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("scroll");
    expect(fireEvent.keyDown(trigger, { key: "Tab" })).toBe(true);
    vi.stubGlobal("innerWidth", 375);
    fireEvent(window, new Event("resize"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
  it("keeps hidden TOC controls out of the DOM, closes on Escape and restores trigger focus", () => {
    render(createElement(Component, { headers: [{ id: "heading", text: "Heading", level: 2 }] }));
    expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.queryByText("Heading")).toBeNull();
    const trigger = screen.getByRole("button", { name: "post_toc" }); trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "post_toc" }); expect(document.activeElement).toBe(dialog);
    const heading = within(dialog).getByRole("link", { name: "Heading" }); heading.focus(); fireEvent.keyDown(heading, { key: "Tab" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "post_toc_close" }));
    fireEvent.keyDown(dialog, { key: "Escape" }); expect(screen.queryByRole("dialog")).toBeNull(); expect(document.activeElement).toBe(trigger);
  });
});

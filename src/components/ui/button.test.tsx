// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
import { Button } from "./button";

afterEach(cleanup);

describe("Button asChild", () => {
  it("renders the child element and composes its click handler", () => {
    const childClick = vi.fn();
    const buttonClick = vi.fn();
    const childRef = createRef<HTMLAnchorElement>();
    const { container } = render(
      createElement(
        Button,
        { asChild: true, onClick: buttonClick },
        createElement(
          "a",
          { href: "/", onClick: childClick, ref: childRef },
          "Continue",
        ),
      ),
    );

    const link = screen.getByRole("link", { name: "Continue" });
    expect(container.querySelector("button")).toBeNull();
    expect(childRef.current).toBe(link);

    fireEvent.click(link);
    expect(childClick).toHaveBeenCalledOnce();
    expect(buttonClick).toHaveBeenCalledOnce();
    expect(childClick.mock.invocationCallOrder[0]).toBeLessThan(
      buttonClick.mock.invocationCallOrder[0],
    );
  });

  it("composes focus and pointer events without dropping child behavior", () => {
    const childFocus = vi.fn();
    const buttonFocus = vi.fn();
    const childEnter = vi.fn();
    const buttonEnter = vi.fn();
    render(
      createElement(
        Button,
        { asChild: true, onFocus: buttonFocus, onMouseEnter: buttonEnter },
        createElement(
          "a",
          { href: "/", onFocus: childFocus, onMouseEnter: childEnter },
          "Focus",
        ),
      ),
    );
    const link = screen.getByRole("link", { name: "Focus" });
    fireEvent.focus(link);
    fireEvent.mouseEnter(link);
    expect(childFocus).toHaveBeenCalledOnce();
    expect(buttonFocus).toHaveBeenCalledOnce();
    expect(childEnter).toHaveBeenCalledOnce();
    expect(buttonEnter).toHaveBeenCalledOnce();
    expect(childFocus.mock.invocationCallOrder[0]).toBeLessThan(
      buttonFocus.mock.invocationCallOrder[0],
    );
  });

  it("honors a child preventing a wrapper focus action", () => {
    const focus = vi.fn();
    render(
      createElement(
        Button,
        { asChild: true, onFocus: focus },
        createElement(
          "a",
          { href: "/", onFocus: (event) => event.preventDefault() },
          "Prevent",
        ),
      ),
    );
    fireEvent.focus(screen.getByRole("link", { name: "Prevent" }));
    expect(focus).not.toHaveBeenCalled();
  });

  it("keeps a disabled child link from navigating", () => {
    const click = vi.fn();
    render(
      createElement(
        Button,
        { asChild: true, disabled: true },
        createElement(
          "a",
          { href: "/danger", onClick: click, tabIndex: 0 },
          "Disabled",
        ),
      ),
    );

    const link = screen.getByRole("link", { name: "Disabled" });
    expect(link.getAttribute("aria-disabled")).toBe("true");
    expect(link.tabIndex).toBe(-1);
    expect(fireEvent.click(link)).toBe(false);
    expect(click).not.toHaveBeenCalled();
  });
});

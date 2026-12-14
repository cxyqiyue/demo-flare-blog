// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./hover-card";

afterEach(cleanup);

describe("HoverCardTrigger asChild", () => {
  it("clones one interactive child and keeps its handlers", () => {
    const childFocus = vi.fn();
    const { container } = render(
      createElement(
        HoverCard,
        null,
        createElement(
          HoverCardTrigger,
          { asChild: true, onFocus: vi.fn() },
          createElement("button", { onFocus: childFocus }, "Open profile"),
        ),
        createElement(HoverCardContent, null, "Profile preview"),
      ),
    );

    const trigger = screen.getByRole("button", { name: "Open profile" });
    expect(container.querySelectorAll("button")).toHaveLength(1);
    fireEvent.focus(trigger);
    expect(childFocus).toHaveBeenCalledOnce();
    expect(screen.getByText("Profile preview").className).toContain(
      "group-focus-within/hovercard:visible",
    );
  });
});

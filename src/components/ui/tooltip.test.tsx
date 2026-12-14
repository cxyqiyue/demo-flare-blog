// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

afterEach(cleanup);

describe("TooltipTrigger asChild", () => {
  it("preserves child focus handlers and renders Flare tooltip typography", () => {
    const childFocus = vi.fn();
    render(
      createElement(
        Tooltip,
        null,
        createElement(
          TooltipTrigger,
          { asChild: true },
          createElement("button", { onFocus: childFocus }, "More information"),
        ),
        createElement(TooltipContent, null, "Additional details"),
      ),
    );

    const trigger = screen.getByRole("button", { name: "More information" });
    fireEvent.focus(trigger);
    expect(childFocus).toHaveBeenCalledOnce();

    const content = screen.getByText("Additional details");
    expect(content.className).toContain("font-sans");
    expect(content.className).not.toContain("font-mono");
    expect(content.getAttribute("role")).toBe("tooltip");
    expect(trigger.getAttribute("aria-describedby")).toBe(content.id);
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(trigger.getAttribute("aria-describedby")).toBeNull();
  });

  it("preserves an existing description and does not submit a form from its default trigger", () => {
    const submit = vi.fn((event: React.FormEvent<HTMLFormElement>) =>
      event.preventDefault(),
    );
    render(
      createElement(
        "form",
        { onSubmit: submit },
        createElement("p", { id: "existing-help" }, "Persistent help"),
        createElement(
          Tooltip,
          null,
          createElement(
            TooltipTrigger,
            { "aria-describedby": "existing-help" },
            "Help",
          ),
          createElement(TooltipContent, null, "Tooltip help"),
        ),
      ),
    );
    const trigger = screen.getByRole("button", { name: "Help" });
    fireEvent.focus(trigger);
    const tooltip = screen.getByRole("tooltip");
    expect(trigger.getAttribute("aria-describedby")?.split(" ")).toEqual([
      "existing-help",
      tooltip.id,
    ]);
    fireEvent.click(trigger);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.blur(trigger);
    expect(trigger.getAttribute("aria-describedby")).toBe("existing-help");
  });
});

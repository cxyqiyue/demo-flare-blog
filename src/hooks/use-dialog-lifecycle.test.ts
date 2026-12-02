// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDialogLifecycle } from "./use-dialog-lifecycle";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});

function Fixture({ explicit = false }: { explicit?: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  useDialogLifecycle(
    open,
    panel,
    () => setOpen(false),
    first,
    explicit ? trigger : undefined,
  );
  return createElement(
    "div",
    null,
    createElement(
      "button",
      { ref: trigger, onClick: () => setOpen(true) },
      "Trigger",
    ),
    open
      ? createPortal(
          createElement(
            "div",
            { ref: panel, role: "dialog", tabIndex: -1 },
            createElement("button", { ref: first }, "First"),
            createElement("button", null, "Last"),
          ),
          document.body,
        )
      : null,
  );
}

describe("useDialogLifecycle return focus compatibility", () => {
  it("uses the explicit trigger after pointer opening without focus", () => {
    const previous = document.createElement("button");
    document.body.appendChild(previous);
    previous.focus();
    render(createElement(Fixture, { explicit: true }));
    fireEvent.click(screen.getByRole("button", { name: "Trigger" }));
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    expect(document.activeElement).toBe(first);
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "Escape" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Trigger" }),
    );
  });

  it("keeps the original active-element fallback when returnFocusRef is omitted", () => {
    const previous = document.createElement("button");
    document.body.appendChild(previous);
    previous.focus();
    document.body.style.overflow = "clip";
    const view = render(createElement(Fixture));
    fireEvent.click(screen.getByRole("button", { name: "Trigger" }));
    expect(document.body.style.overflow).toBe("hidden");
    view.unmount();
    expect(document.activeElement).toBe(previous);
    expect(document.body.style.overflow).toBe("clip");
    expect(fireEvent.keyDown(previous, { key: "Tab" })).toBe(true);
  });

  it("does not try to refocus a detached explicit trigger", () => {
    const view = render(createElement(Fixture, { explicit: true }));
    const trigger = screen.getByRole("button", { name: "Trigger" });
    fireEvent.click(trigger);
    const focus = vi.spyOn(trigger, "focus");
    trigger.remove();
    view.unmount();
    expect(focus).not.toHaveBeenCalled();
    expect(document.body.style.overflow).toBe("");
  });
});

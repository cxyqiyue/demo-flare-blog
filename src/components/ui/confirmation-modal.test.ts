// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ isFlare: false, isFuwari: false }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: {
    common_confirm: () => "Confirm",
    common_cancel: () => "Cancel",
    common_close: () => "Close",
    common_processing: () => "Processing",
    common_irreversible: () => "Irreversible",
    common_modal_state_danger: () => "Danger",
    common_modal_state_confirm: () => "Confirmation",
  },
}));

import ConfirmationModal from "./confirmation-modal";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});

describe.each([
  "default",
  "fuwari",
  "flare",
] as const)("%s confirmation modal", (name) => {
  function setTheme() {
    theme.isFlare = name === "flare";
    theme.isFuwari = name === "fuwari";
  }

  it("removes closed destructive controls from the DOM and keyboard order", () => {
    setTheme();
    const onConfirm = vi.fn();
    const view = render(
      createElement(ConfirmationModal, {
        isOpen: true,
        title: "Delete item",
        message: "Delete this item?",
        onClose: vi.fn(),
        onConfirm,
      }),
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    view.rerender(
      createElement(ConfirmationModal, {
        isOpen: false,
        title: "Delete item",
        message: "Delete this item?",
        onClose: vi.fn(),
        onConfirm,
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Confirm", hidden: true }),
    ).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("focuses the named dialog, traps Tab, closes on Escape, and restores focus", () => {
    setTheme();
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const view = render(
      createElement(ConfirmationModal, {
        isOpen: true,
        title: "Delete item",
        message: "Delete this item?",
        onClose,
        onConfirm: vi.fn(),
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Delete item" });
    expect(document.activeElement).toBe(dialog);
    expect(document.body.style.overflow).toBe("hidden");
    expect(trigger.inert).toBe(true);
    const buttons = within(dialog).getAllByRole("button");
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(buttons[0]);
    buttons[buttons.length - 1].focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.inert).toBe(false);
    expect(document.body.style.overflow).toBe("");
  });

  it("prevents all dismiss and confirm actions while processing", () => {
    setTheme();
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const onSecondaryConfirm = vi.fn();
    render(
      createElement(ConfirmationModal, {
        isOpen: true,
        isLoading: true,
        title: "Delete item",
        message: "Delete this item?",
        onClose,
        onConfirm,
        onSecondaryConfirm,
        secondaryConfirmLabel: "Save first",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Delete item" });
    for (const button of within(dialog).getAllByRole("button")) {
      expect(button.hasAttribute("disabled")).toBe(true);
      fireEvent.click(button);
    }
    fireEvent.keyDown(dialog, { key: "Escape" });
    if (name === "flare") fireEvent.click(dialog.parentElement!);
    else fireEvent.click(dialog.previousElementSibling!);
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onSecondaryConfirm).not.toHaveBeenCalled();
  });
});

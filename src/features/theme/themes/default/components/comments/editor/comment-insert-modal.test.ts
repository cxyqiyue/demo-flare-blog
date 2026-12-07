// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import InsertModal from "./comment-insert-modal";

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("Default comment insert composition", () => {
  it.each([
    "LINK",
    "IMAGE",
  ] as const)("does not submit %s on IME Enter or keyCode 229", (type) => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(
      createElement(InsertModal, {
        type,
        initialUrl: "https://example.test/old",
        onSubmit,
        onClose,
      }),
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, {
      target: { value: "  https://example.test/new  " },
    });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      "https://example.test/new",
    );
  });

  it.each([
    "LINK",
    "IMAGE",
  ] as const)("preserves the %s confirm button", (type) => {
    const onSubmit = vi.fn();
    render(createElement(InsertModal, { type, onSubmit, onClose: vi.fn() }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "https://example.test/new" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "comments_editor_modal_confirm" }),
    );
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      "https://example.test/new",
    );
  });

  it("preserves button submission and empty edited-link removal", () => {
    const onSubmit = vi.fn();
    render(
      createElement(InsertModal, {
        type: "LINK",
        initialUrl: "https://example.test/old",
        onSubmit,
        onClose: vi.fn(),
      }),
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", { name: "comments_editor_modal_remove_link" }),
    );
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("");
  });
});

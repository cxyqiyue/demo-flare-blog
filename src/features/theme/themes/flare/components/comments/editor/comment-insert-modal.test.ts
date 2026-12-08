// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement, Fragment, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({ m: {
  common_close: () => "Close",
  comments_editor_modal_link_title: () => "Insert link",
  comments_editor_modal_image_title: () => "Insert image",
  comments_editor_modal_link_label: () => "Link URL",
  comments_editor_modal_image_label: () => "Image URL",
  comments_editor_modal_cancel: () => "Cancel",
  comments_editor_modal_remove_link: () => "Remove link",
  comments_editor_modal_confirm: () => "Confirm",
} }));

import InsertModal, { type ModalType } from "./comment-insert-modal";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("Flare comment insert dialog", () => {
  it.each(["LINK", "IMAGE"] as const)("labels and focuses the %s input, handles Escape, and restores its opener", (type) => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    document.body.style.overflow = "clip";
    const onClose = vi.fn();
    const onSubmit = vi.fn();
    const modal = (modalType: ModalType) => createElement(InsertModal, { type: modalType, onClose, onSubmit });
    const view = render(modal(null));
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.body.style.overflow).toBe("clip");
    view.rerender(modal(type));

    const dialog = screen.getByRole("dialog", { name: type === "LINK" ? "Insert link" : "Insert image" });
    const input = screen.getByLabelText(type === "LINK" ? "Link URL" : "Image URL");
    expect(document.activeElement).toBe(input);
    expect(dialog.contains(input)).toBe(true);
    for (const element of [
      within(dialog).getByRole("heading"),
      input,
      screen.getByText(type === "LINK" ? "Link URL" : "Image URL"),
      within(dialog).getByRole("button", { name: "Confirm" }),
    ]) {
      expect(element.classList.contains("font-sans")).toBe(true);
      expect(element.classList.contains("text-sm")).toBe(true);
      expect(element.classList.contains("font-mono")).toBe(false);
    }
    expect(document.body.style.overflow).toBe("hidden");
    expect(trigger.inert).toBe(true);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    view.rerender(modal(null));
    expect(document.activeElement).toBe(trigger);
    expect(trigger.inert).toBe(false);
    expect(document.body.style.overflow).toBe("clip");
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(screen.queryByRole("textbox", { hidden: true })).toBeNull();
  });

  it("traps focus, closes from the accessible close button, and isolates portal clicks", () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const onClose = vi.fn();
    const ancestorClick = vi.fn();
    render(createElement("div", { onClick: ancestorClick },
      createElement(InsertModal, { type: "IMAGE", onClose, onSubmit: vi.fn(), initialUrl: "/image.png" }),
    ));
    const dialog = screen.getByRole("dialog", { name: "Insert image" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    const confirm = within(dialog).getByRole("button", { name: "Confirm" });
    close.focus();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    fireEvent.keyDown(confirm, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledOnce();
    expect(ancestorClick).not.toHaveBeenCalled();
  });

  it("submits trimmed URLs on Enter and preserves empty submission to remove an existing link", () => {
    const onSubmit = vi.fn();
    const view = render(createElement(InsertModal, { type: "LINK", initialUrl: "https://example.com/old", onClose: vi.fn(), onSubmit }));
    const input = screen.getByLabelText("Link URL");
    fireEvent.change(input, { target: { value: "  https://example.com/new  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith("https://example.com/new");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(onSubmit).toHaveBeenLastCalledWith("");

    view.rerender(createElement(InsertModal, { type: "IMAGE", onClose: vi.fn(), onSubmit }));
    const imageInput = screen.getByLabelText("Image URL");
    expect((imageInput as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(imageInput, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    fireEvent.change(imageInput, { target: { value: "  https://example.com/image.png  " } });
    fireEvent.keyDown(imageInput, { key: "Enter", isComposing: true });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(imageInput, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith("https://example.com/image.png");
  });

  it("uses unique label IDs for simultaneously mounted insert dialogs", () => {
    render(createElement(Fragment, null,
      createElement(InsertModal, { type: "LINK", onClose: vi.fn(), onSubmit: vi.fn() }),
      createElement(InsertModal, { type: "IMAGE", onClose: vi.fn(), onSubmit: vi.fn() }),
    ));
    const link = screen.getByLabelText("Link URL");
    const image = screen.getByLabelText("Image URL");
    expect(link.id).not.toBe(image.id);
    expect(document.querySelector('label[for="' + link.id + '"]')?.textContent).toBe("Link URL");
    expect(document.querySelector('label[for="' + image.id + '"]')?.textContent).toBe("Image URL");
  });
});

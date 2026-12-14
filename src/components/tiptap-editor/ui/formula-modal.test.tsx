// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ name: "flare" }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return theme.name === "flare";
  },
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { FormulaModal } from "./formula-modal";

const props = () => ({
  isOpen: true,
  mode: "inline" as const,
  initialLatex: "x^2",
  editContext: null,
  onClose: vi.fn(),
  onApply: vi.fn(),
});

afterEach(() => {
  cleanup();
  theme.name = "flare";
  vi.restoreAllMocks();
});

describe("Flare formula portal", () => {
  it("names the dialog, focuses its input, traps Tab, and restores the opener on Escape", () => {
    const onApply = vi.fn();
    function Caller() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open formula
          </button>
          <FormulaModal
            {...props()}
            isOpen={open}
            onClose={() => setOpen(false)}
            onApply={onApply}
          />
        </>
      );
    }
    const view = render(<Caller />);
    const opener = screen.getByRole("button", { name: "Open formula" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", {
      name: "editor_formula_insert",
    });
    const input = screen.getByRole("textbox", { name: "LaTeX" });
    expect(document.activeElement).toBe(input);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(view.container.inert).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    expect(
      screen.getByRole("heading", { level: 2 }).classList.contains("font-mono"),
    ).toBe(false);
    expect(input.classList.contains("font-mono")).toBe(true);
    const first = screen.getByRole("button", { name: "editor_formula_inline" });
    const last = screen.getByRole("button", { name: "editor_formula_apply" });
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(dialog.hasAttribute("inert")).toBe(true);
    expect(dialog.getAttribute("aria-hidden")).toBe("true");
    expect(view.container.inert).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("applies the selected mode and exact edit context once through the keyboard shortcut", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const editContext = { pos: 19, type: "inline" as const };
    render(
      <FormulaModal
        {...props()}
        onApply={onApply}
        onClose={onClose}
        editContext={editContext}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "editor_formula_edit" }),
    ).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "LaTeX" });
    fireEvent.change(input, { target: { value: "  \\frac{a}{b}  " } });
    const block = screen.getByRole("button", { name: "editor_formula_block" });
    fireEvent.click(block);
    expect(block.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "editor_formula_inline" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onApply).toHaveBeenCalledExactlyOnceWith(
      "\\frac{a}{b}",
      "block",
      editContext,
    );
    expect(onApply.mock.calls[0][2]).toBe(editContext);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("blocks empty and closing-transition applies and does not intercept shortcuts outside the panel", () => {
    const options = props();
    const view = render(<FormulaModal {...options} />);
    const input = screen.getByRole("textbox", { name: "LaTeX" });
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(options.onApply).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "  " } });
    const apply = screen.getByRole<HTMLButtonElement>("button", {
      name: "editor_formula_apply",
    });
    expect(apply.disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(options.onApply).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "new" } });
    view.rerender(<FormulaModal {...options} isOpen={false} />);
    fireEvent.click(apply);
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(options.onApply).not.toHaveBeenCalled();
  });

  it("associates parsing feedback with the LaTeX field and recovers its reading preview", async () => {
    render(<FormulaModal {...props()} />);
    const input = screen.getByRole("textbox", { name: "LaTeX" });
    fireEvent.change(input, { target: { value: "\\frac{" } });
    const error = await screen.findByRole("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(error.id);
    fireEvent.change(input, { target: { value: "x + 1" } });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(
      screen
        .getByRole("region", { name: "editor_formula_preview" })
        .querySelector(".katex"),
    ).toBeTruthy();
  });
});

describe("legacy formula themes", () => {
  it.each([
    "default",
    "fuwari",
  ])("preserves %s command styling and global apply/Escape callbacks", (name) => {
    theme.name = name;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    const options = props();
    render(<FormulaModal {...options} />);
    expect(screen.getByText("FORMULA")).toBeTruthy();
    const title = screen.getByText("editor_formula_insert");
    expect(title.tagName).toBe("SPAN");
    expect(title.classList.contains("font-mono")).toBe(true);
    expect(
      screen.getByRole("button", { name: "[ editor_formula_apply ]" }),
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(options.onApply).toHaveBeenCalledExactlyOnceWith(
      "x^2",
      "inline",
      null,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(options.onClose).toHaveBeenCalledOnce();
  });
});

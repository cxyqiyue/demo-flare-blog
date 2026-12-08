// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement, type ChangeEvent } from "react";
import { useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ name: "flare" }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() { return theme.name === "flare"; },
  get isFuwari() { return theme.name === "fuwari"; },
}));
import DropdownMenu from "./dropdown-menu";
import { Select } from "./select";

const choices = () => [
  createElement("option", { key: "a", value: "a" }, "Apple"),
  createElement("option", { key: "b", value: "b", disabled: true }, "Banana"),
  createElement("option", { key: "c", value: "c" }, "Cherry"),
  createElement("optgroup", { key: "d", label: "Unavailable", disabled: true },
    createElement("option", { value: "d" }, "Disabled group")),
  createElement("option", { key: "e", value: "e" }, "Clementine"),
];
const select = (props = {}) => createElement(Select, {
  "aria-label": "Fruit", name: "fruit", defaultValue: "a", ...props,
}, choices());

beforeEach(() => { theme.name = "flare"; });
afterEach(cleanup);

describe("Flare Select DOM interaction", () => {
  it("opens by keyboard, skips disabled choices, commits through the real named select and returns focus", () => {
    const onChange = vi.fn((event: ChangeEvent<HTMLSelectElement>) => ({
      target: event.target.tagName, value: event.target.value, name: event.target.name,
    }));
    const { container } = render(createElement("form", null, select({ onChange })));
    const trigger = screen.getByRole("combobox", { name: "Fruit" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const list = screen.getByRole("listbox");
    expect(document.activeElement).toBe(list);
    expect(trigger.getAttribute("aria-controls")).toBe(list.id);
    expect(within(list).getByRole("option", { name: "Banana" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(list.getAttribute("aria-activedescendant")).toBe(within(list).getByRole("option", { name: "Cherry" }).id);
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.results[0].value).toEqual({ target: "SELECT", value: "c", name: "fruit" });
    expect(new FormData(container.querySelector("form")!).get("fruit")).toBe("c");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.textContent).toContain("Cherry");
  });

  it("cancels with Escape, supports Home/End and does not emit a change for the current value", () => {
    const onChange = vi.fn();
    render(select({ onChange }));
    const trigger = screen.getByRole("combobox");
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "End" });
    expect(screen.getByRole("listbox").getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Clementine" }).id);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Home" });
    expect(screen.getByRole("listbox").getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Apple" }).id);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Apple" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("matches multi-letter typeahead and cycles repeated initial letters", () => {
    render(select());
    const trigger = screen.getByRole("combobox");
    fireEvent.keyDown(trigger, { key: "c" });
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "l" });
    expect(list.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Clementine" }).id);
    fireEvent.keyDown(list, { key: "Escape" });
    fireEvent.keyDown(trigger, { key: "c" });
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "c" });
    expect(screen.getByRole("listbox").getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Clementine" }).id);
  });

  it("keeps controlled value authoritative and follows external updates", () => {
    const onChange = vi.fn();
    const view = render(select({ value: "a", defaultValue: undefined, onChange }));
    const trigger = screen.getByRole("combobox");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Cherry" }));
    expect(onChange).toHaveBeenCalledOnce();
    expect(trigger.textContent).toContain("Apple");
    expect(view.container.querySelector("select")?.value).toBe("a");
    view.rerender(select({ value: "e", defaultValue: undefined, onChange }));
    expect(trigger.textContent).toContain("Clementine");
    expect(view.container.querySelector("select")?.value).toBe("e");
  });

  it("does not open or submit when disabled and excludes disabled selections", () => {
    const onChange = vi.fn();
    const { container } = render(createElement("form", null, select({ disabled: true, onChange })));
    const trigger = screen.getByRole("combobox") as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(new FormData(container.querySelector("form")!).has("fruit")).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps disabled options inert, dismisses on outside focus and closes when disabled while open", () => {
    const onChange = vi.fn();
    const view = render(createElement("div", null, select({ onChange }), createElement("button", null, "Outside")));
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "Banana" }));
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    act(() => screen.getByRole("button", { name: "Outside" }).focus());
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(screen.getByRole("combobox"));
    view.rerender(createElement("div", null, select({ disabled: true, onChange }), createElement("button", null, "Outside")));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("restores its uncontrolled label on form reset and routes invalid focus to the visible trigger", async () => {
    const view = render(createElement("form", null, select()));
    const trigger = screen.getByRole("combobox");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Cherry" }));
    await act(async () => view.container.querySelector("form")!.reset());
    expect(trigger.textContent).toContain("Apple");
    expect(new FormData(view.container.querySelector("form")!).get("fruit")).toBe("a");
    fireEvent.invalid(view.container.querySelector("select")!);
    expect(document.activeElement).toBe(trigger);
  });

  it("chooses the first enabled option when no defaultValue is supplied", () => {
    render(createElement(Select, { "aria-label": "Enabled" },
      createElement("option", { value: "a", disabled: true }, "Disabled first"),
      createElement("option", { value: "b" }, "Enabled first")));
    expect(screen.getByRole("combobox").textContent).toContain("Enabled first");
  });
  it("preserves registered native refs, values and reset with React Hook Form", async () => {
    const submitted = vi.fn();
    function RegisteredForm() {
      const { register, watch, reset, handleSubmit } = useForm<{ fruit: string }>({
        defaultValues: { fruit: "c" },
      });
      return createElement("form", { onSubmit: handleSubmit(submitted) },
        createElement(Select, { ...register("fruit"), "aria-label": "Registered fruit" }, choices()),
        createElement("output", { "data-testid": "current-fruit" }, watch("fruit")),
        createElement("button", { type: "button", onClick: () => reset({ fruit: "a" }) }, "Reset fruit"),
        createElement("button", { type: "submit" }, "Submit fruit"));
    }
    const view = render(createElement(RegisteredForm));
    const trigger = screen.getByRole("combobox", { name: "Registered fruit" });
    expect(view.container.querySelector("select")?.value).toBe("c");
    expect(trigger.textContent).toContain("Cherry");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Clementine" }));
    expect(screen.getByTestId("current-fruit").textContent).toBe("e");
    await act(async () => fireEvent.submit(view.container.querySelector("form")!));
    expect(submitted.mock.calls[0][0]).toEqual({ fruit: "e" });
    fireEvent.click(screen.getByRole("button", { name: "Reset fruit" }));
    expect(screen.getByTestId("current-fruit").textContent).toBe("a");
    expect(trigger.textContent).toContain("Apple");
  });
});

describe("shared select presentation compatibility", () => {
  it.each(["default", "fuwari"])("keeps %s as a native select with native onChange/name/disabled semantics", (name) => {
    theme.name = name;
    const onChange = vi.fn();
    const view = render(select({ onChange }));
    const native = view.container.querySelector("select")!;
    expect(native.tagName).toBe("SELECT");
    fireEvent.change(native, { target: { value: "c" } });
    expect(native.value).toBe("c");
    expect(native.name).toBe("fruit");
    expect(onChange).toHaveBeenCalledOnce();
    view.rerender(select({ disabled: true, onChange }));
    expect(native.disabled).toBe(true);
  });

  it("keeps multi-select and size lists native in Flare", () => {
    const view = render(select({ multiple: true, defaultValue: ["a", "c"] }));
    expect(screen.getByRole("listbox").tagName).toBe("SELECT");
    view.rerender(select({ size: 4 }));
    expect(screen.getByRole("listbox").tagName).toBe("SELECT");
  });

  it.each(["default", "fuwari", "flare"])("retains the %s DropdownMenu value callback", (name) => {
    theme.name = name;
    const onChange = vi.fn();
    render(createElement(DropdownMenu, {
      value: "a", options: [{ value: "a", label: "Apple" }, { value: "c", label: "Cherry" }], onChange,
    }));
    fireEvent.click(screen.getByRole(name === "flare" ? "combobox" : "button", { name: "Apple" }));
    fireEvent.click(screen.getByRole(name === "flare" ? "option" : "button", { name: "Cherry" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("c");
  });
});

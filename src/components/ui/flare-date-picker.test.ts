// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
import { calendarDay, FlareDatePicker, formatCalendarDay } from "./flare-date-picker";

afterEach(cleanup);

function picker(value = "2026-01-31", onChange = vi.fn()) {
  return createElement(FlareDatePicker, { value, onChange, "aria-label": "Published date" });
}

function currentDay() {
  return screen.getByRole("grid").querySelector<HTMLButtonElement>('button[tabindex="0"]')!;
}

describe("Flare local calendar date semantics", () => {
  it.each(["2026-01-01", "2024-02-29", "2026-03-08", "2026-11-01", "2026-12-31", "0001-01-01"])("preserves %s without UTC conversion", (value) => {
    expect(formatCalendarDay(calendarDay(value))).toBe(value);
    expect(calendarDay(value).getHours()).toBe(12);
    const onChange = vi.fn();
    render(picker(value, onChange));
    fireEvent.click(screen.getByRole("button", { name: "Published date" }));
    const selected = currentDay();
    expect(selected.parentElement?.getAttribute("aria-selected")).toBe("true");
    fireEvent.click(selected);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(value);
  });

  it("uses today for invalid dates without normalizing February 30 into March", () => {
    const today = formatCalendarDay(new Date());
    expect(formatCalendarDay(calendarDay("2026-02-30"))).toBe(today);
    expect(formatCalendarDay(calendarDay("0000-01-01"))).toBe(today);
    expect(formatCalendarDay(calendarDay(""))).toBe(today);
  });
});

describe("Flare date calendar DOM interaction", () => {
  it("opens with the keyboard, announces a grid, moves days/weeks and restores focus on Escape", () => {
    const onChange = vi.fn();
    render(picker("2026-01-31", onChange));
    const trigger = screen.getByRole("button", { name: "Published date" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const dialog = screen.getByRole("dialog", { name: "Published date" });
    expect(trigger.getAttribute("aria-controls")).toBe(dialog.id);
    expect(within(dialog).getAllByRole("columnheader").map((day) => day.getAttribute("aria-label"))).toEqual(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
    expect(document.activeElement).toBe(currentDay());
    fireEvent.keyDown(currentDay(), { key: "ArrowRight" });
    expect(screen.getByRole("grid", { name: "February 2026" })).toBeTruthy();
    expect(currentDay().getAttribute("aria-label")).toBe("February 1, 2026");
    fireEvent.keyDown(currentDay(), { key: "ArrowDown" });
    expect(currentDay().getAttribute("aria-label")).toBe("February 8, 2026");
    fireEvent.keyDown(currentDay(), { key: "End" });
    expect(currentDay().getAttribute("aria-label")).toBe("February 14, 2026");
    fireEvent.keyDown(currentDay(), { key: "Home" });
    expect(currentDay().getAttribute("aria-label")).toBe("February 8, 2026");
    fireEvent.keyDown(currentDay(), { key: "ArrowUp" });
    fireEvent.keyDown(currentDay(), { key: "ArrowLeft" });
    expect(currentDay().getAttribute("aria-label")).toBe("January 31, 2026");
    fireEvent.keyDown(currentDay(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clamps PageUp/PageDown month/year navigation around leap day and retains four-digit early years", () => {
    const view = render(picker("2024-01-31"));
    fireEvent.click(screen.getByRole("button", { name: "Published date" }));
    fireEvent.keyDown(currentDay(), { key: "PageDown" });
    expect(currentDay().getAttribute("aria-label")).toBe("February 29, 2024");
    fireEvent.keyDown(currentDay(), { key: "PageDown", shiftKey: true });
    expect(currentDay().getAttribute("aria-label")).toBe("February 28, 2025");
    fireEvent.keyDown(currentDay(), { key: "PageUp" });
    expect(currentDay().getAttribute("aria-label")).toBe("January 28, 2025");
    view.rerender(picker("0001-01-01"));
    expect(screen.getByRole("grid", { name: "January 1" })).toBeTruthy();
    fireEvent.keyDown(currentDay(), { key: "ArrowLeft" });
    expect(currentDay().textContent).toBe("1");
    expect(screen.getByRole("grid", { name: "January 1" })).toBeTruthy();
  });

  it("selects the focused local day, returns focus and follows external values while open", () => {
    const onChange = vi.fn();
    const view = render(picker("2026-03-01", onChange));
    const trigger = screen.getByRole("button", { name: "Published date" });
    fireEvent.click(trigger);
    fireEvent.keyDown(currentDay(), { key: "ArrowDown" });
    fireEvent.click(currentDay());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-03-08");
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(picker("2026-05-03", onChange));
    fireEvent.click(trigger);
    expect(screen.getByRole("grid", { name: "May 2026" })).toBeTruthy();
    view.rerender(picker("2026-11-01", onChange));
    expect(screen.getByRole("grid", { name: "November 2026" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "November 1, 2026" }));
  });

  it("resets browsed month on reopen, closes outside without stealing focus and clears explicitly", () => {
    const onChange = vi.fn();
    const { rerender } = render(createElement("div", null, picker("2026-01-31", onChange), createElement("button", null, "Outside")));
    const trigger = screen.getByRole("button", { name: "Published date" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "pagination_next" }));
    expect(screen.getByRole("grid", { name: "February 2026" })).toBeTruthy();
    act(() => screen.getByRole("button", { name: "Outside" }).focus());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Outside" }));
    fireEvent.click(trigger);
    expect(screen.getByRole("grid", { name: "January 2026" })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
    expect(document.activeElement).toBe(trigger);
    rerender(createElement("div", null, picker(""), createElement("button", null, "Outside")));
    expect(trigger.textContent).toBe("common_select_date");
  });
});

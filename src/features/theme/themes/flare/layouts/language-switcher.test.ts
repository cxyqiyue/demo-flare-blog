// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageSwitcher } from "./language-switcher";

const localeState = vi.hoisted(() => ({ current: "en", setLocale: vi.fn() }));

vi.mock("@/paraglide/runtime", () => ({
  getLocale: () => localeState.current,
  setLocale: localeState.setLocale,
}));
vi.mock("@/paraglide/messages", () => ({
  m: { common_switch_language: () => "Switch language" },
}));

afterEach(() => {
  cleanup();
  localeState.current = "en";
  localeState.setLocale.mockClear();
});

describe("LanguageSwitcher", () => {
  it("announces the current language, navigates with keys and restores focus on Escape", () => {
    render(createElement(LanguageSwitcher));
    const trigger = screen.getByRole("button", { name: "Switch language" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);

    const menu = screen.getByRole("menu", { name: "Switch language" });
    const english = screen.getByRole("menuitemradio", { name: "English" });
    const chinese = screen.getByRole("menuitemradio", { name: "中文" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(menu.id);
    expect(english.getAttribute("aria-checked")).toBe("true");
    expect(chinese.getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement).toBe(english);

    fireEvent.keyDown(english, { key: "ArrowDown" });
    expect(document.activeElement).toBe(chinese);
    fireEvent.keyDown(chinese, { key: "ArrowUp" });
    expect(document.activeElement).toBe(english);
    fireEvent.keyDown(english, { key: "Home" });
    expect(document.activeElement).toBe(chinese);
    fireEvent.keyDown(chinese, { key: "End" });
    expect(document.activeElement).toBe(english);
    fireEvent.keyDown(english, { key: "Escape" });

    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it.each([false, true])("closes on Tab (shift=%s) without preventing native traversal", (shiftKey) => {
    render(createElement(LanguageSwitcher));
    const trigger = screen.getByRole("button", { name: "Switch language" });
    fireEvent.click(trigger);
    const currentOption = screen.getByRole("menuitemradio", { name: "English" });

    expect(fireEvent.keyDown(currentOption, { key: "Tab", shiftKey })).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    ["ArrowDown", "中文"],
    ["ArrowUp", "English"],
  ])("opens at the expected option with %s", (key, name) => {
    render(createElement(LanguageSwitcher));
    fireEvent.keyDown(screen.getByRole("button", { name: "Switch language" }), { key });
    expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name }));
  });

  it("dismisses on outside pointer and focus without stealing outside focus", () => {
    render(createElement("div", null,
      createElement(LanguageSwitcher),
      createElement("button", { type: "button" }, "Outside"),
    ));
    const trigger = screen.getByRole("button", { name: "Switch language" });
    const outside = screen.getByRole("button", { name: "Outside" });
    fireEvent.click(trigger);
    fireEvent.pointerDown(outside);
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(trigger);
    act(() => outside.focus());
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it("selects a new locale, restores focus and skips reloading the current locale", () => {
    render(createElement(LanguageSwitcher));
    const trigger = screen.getByRole("button", { name: "Switch language" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "English" }));
    expect(localeState.setLocale).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "中文" }));
    expect(localeState.setLocale).toHaveBeenCalledExactlyOnceWith("zh");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/paraglide/messages", () => ({ m: { common_close: () => "关闭" } }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));

import { Checkbox } from "./checkbox";
import { FlareDialog } from "./flare-dialog";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("Flare dialog", () => {
  it("focuses the panel, closes on Escape, and restores the trigger", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const view = render(
      createElement(
        FlareDialog,
        {
          open: true,
          title: "编辑目录",
          onClose,
        },
        createElement("input", { "aria-label": "名称" }),
      ),
    );
    const dialog = screen.getByRole("dialog", { name: "编辑目录" });
    expect(document.activeElement).toBe(dialog);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");
    trigger.remove();
  });

  it("does not dismiss the parent when a nested file picker is open", () => {
    const onClose = vi.fn();
    render(
      createElement(
        FlareDialog,
        {
          open: true,
          title: "移动媒体",
          onClose,
        },
        createElement(
          "div",
          { "data-flare-popover": "true", tabIndex: 0 },
          createElement("button", { type: "button" }, "文件夹选项"),
        ),
      ),
    );
    const popover = screen.getByText("文件夹选项");
    popover.focus();
    fireEvent.keyDown(popover, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("prevents dismissal while a save is pending", () => {
    const onClose = vi.fn();
    render(
      createElement(
        FlareDialog,
        {
          open: true,
          busy: true,
          title: "保存中",
          onClose,
        },
        "内容",
      ),
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(
      screen.getByRole("button", { name: "关闭" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Flare dialog stack", () => {
  function background() {
    const trigger = document.createElement("button");
    const alreadyInert = document.createElement("section");
    alreadyInert.inert = true;
    alreadyInert.setAttribute("inert", "");
    document.body.appendChild(trigger);
    document.body.appendChild(alreadyInert);
    document.body.style.setProperty("overflow", "auto", "important");
    trigger.focus();
    return { trigger, alreadyInert, priority: document.body.style.getPropertyPriority("overflow") };
  }

  function dialog(title: string, onClose = vi.fn()) {
    return createElement(
      FlareDialog,
      { open: true, title, onClose },
      createElement("input", { "aria-label": title + " field" }),
    );
  }

  it("keeps the page locked until the last nested dialog closes and restores each opener", () => {
    const { trigger, alreadyInert, priority } = background();
    const lowerClose = vi.fn();
    const lower = render(dialog("Lower", lowerClose));
    const lowerPanel = screen.getByRole("dialog", { name: "Lower" });
    const lowerOverlay = lowerPanel.parentElement!;
    const nestedTrigger = screen.getByRole("textbox", { name: "Lower field" });
    nestedTrigger.focus();
    const upperClose = vi.fn();
    const upper = render(dialog("Upper", upperClose));
    const upperPanel = screen.getByRole("dialog", { name: "Upper" });

    expect(lowerOverlay.inert).toBe(true);
    expect(lower.container.inert).toBe(true);
    expect(upperPanel.parentElement?.inert).toBe(false);
    expect(document.activeElement).toBe(upperPanel);
    fireEvent.keyDown(lowerPanel, { key: "Escape" });
    fireEvent.click(lowerOverlay);
    expect(lowerClose).not.toHaveBeenCalled();
    fireEvent.keyDown(upperPanel, { key: "Escape" });
    expect(upperClose).toHaveBeenCalledOnce();

    upper.unmount();
    expect(document.activeElement).toBe(nestedTrigger);
    expect(lowerOverlay.inert).toBe(false);
    expect(lowerOverlay.hasAttribute("aria-hidden")).toBe(false);
    expect(trigger.inert).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    lower.unmount();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.inert).toBe(false);
    expect(alreadyInert.inert).toBe(true);
    expect(alreadyInert.hasAttribute("inert")).toBe(true);
    expect(document.body.style.overflow).toBe("auto");
    expect(document.body.style.getPropertyPriority("overflow")).toBe(priority);
  });

  it("keeps the top dialog active when a lower dialog closes first", () => {
    const { trigger, alreadyInert } = background();
    const lower = render(dialog("Lower"));
    screen.getByRole("textbox", { name: "Lower field" }).focus();
    const upper = render(dialog("Upper"));
    const upperPanel = screen.getByRole("dialog", { name: "Upper" });
    lower.unmount();

    expect(document.activeElement).toBe(upperPanel);
    expect(upperPanel.parentElement?.inert).toBe(false);
    expect(trigger.inert).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    upper.unmount();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.inert).toBe(false);
    expect(alreadyInert.inert).toBe(true);
    expect(document.body.style.overflow).toBe("auto");
  });

  it("orders dialogs mounted in the same React tree and contains portal events", () => {
    const { trigger } = background();
    const parentClose = vi.fn();
    const childClose = vi.fn();
    const ancestorClick = vi.fn();
    const ancestorKeyDown = vi.fn();
    const tree = (childOpen: boolean) => createElement(
      "div",
      { onClick: ancestorClick, onKeyDown: ancestorKeyDown },
      createElement(
        FlareDialog,
        { open: true, title: "Parent", onClose: parentClose },
        createElement(
          FlareDialog,
          { open: childOpen, title: "Child", onClose: childClose },
          createElement("button", { type: "button" }, "Child action"),
        ),
      ),
    );
    const view = render(tree(true));
    const child = screen.getByRole("dialog", { name: "Child" });
    const parent = screen.getByRole("dialog", { hidden: true, name: "Parent" });
    expect(document.activeElement).toBe(child);
    expect(parent.parentElement?.inert).toBe(true);
    expect(Number(child.parentElement?.style.zIndex)).toBeGreaterThan(Number(parent.parentElement?.style.zIndex));
    fireEvent.click(within(child).getByRole("button", { name: "Child action" }));
    fireEvent.keyDown(child, { key: "Escape" });
    expect(childClose).toHaveBeenCalledOnce();
    expect(parentClose).not.toHaveBeenCalled();
    expect(ancestorClick).not.toHaveBeenCalled();
    expect(ancestorKeyDown).not.toHaveBeenCalled();

    view.rerender(tree(false));
    expect(document.activeElement).toBe(parent);
    expect(parent.parentElement?.inert).toBe(false);
    view.unmount();
    expect(document.activeElement).toBe(trigger);
  });

  it("traps Tab only in the top dialog and skips hidden or untabbable controls", () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const lower = render(dialog("Lower"));
    const lowerPanel = screen.getByRole("dialog", { name: "Lower" });
    render(createElement(
      FlareDialog,
      { open: true, title: "Upper", onClose: vi.fn() },
      createElement("button", { type: "button", disabled: true }, "Disabled"),
      createElement("button", { type: "button", tabIndex: -1 }, "Untabbable"),
      createElement("button", { type: "button" }, "Last"),
      createElement("div", { hidden: true }, createElement("button", { type: "button" }, "Hidden")),
    ));
    const upper = screen.getByRole("dialog", { name: "Upper" });
    const first = within(upper).getByRole("button", { name: "关闭" });
    const last = within(upper).getByRole("button", { name: "Last" });
    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(lowerPanel, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    lower.unmount();
  });

  it("lets popovers handle Escape with their native listener", () => {
    const onClose = vi.fn();
    const nativeEscape = vi.fn();
    window.addEventListener("keydown", nativeEscape);
    try {
      render(createElement(
        FlareDialog,
        { open: true, title: "Files", onClose },
        createElement("div", { "data-flare-popover": "true" },
          createElement("button", { type: "button" }, "Folder")),
      ));
      const option = screen.getByRole("button", { name: "Folder" });
      option.focus();
      fireEvent.keyDown(option, { key: "Escape" });
      expect(onClose).not.toHaveBeenCalled();
      expect(nativeEscape).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("keydown", nativeEscape);
    }
  });

  it("passes the original overflow priority back when unlocking", () => {
    document.body.style.overflow = "scroll";
    vi.spyOn(document.body.style, "getPropertyPriority").mockReturnValueOnce("important");
    const setProperty = vi.spyOn(document.body.style, "setProperty");
    const view = render(dialog("Priority"));
    expect(setProperty).toHaveBeenCalledWith("overflow", "hidden", "important");
    view.unmount();
    expect(setProperty).toHaveBeenLastCalledWith("overflow", "scroll", "important");
  });

  it("restores the page after React Strict Mode effect replay", () => {
    const { trigger, alreadyInert } = background();
    const view = render(createElement(StrictMode, null, dialog("Strict")));
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Strict" }));
    view.unmount();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.inert).toBe(false);
    expect(alreadyInert.inert).toBe(true);
    expect(document.body.style.overflow).toBe("auto");
  });
});

describe("Flare checkbox", () => {
  it("supports uncontrolled form registration and controlled callbacks", () => {
    const onChange = vi.fn();
    const onCheckedChange = vi.fn();
    render(
      createElement(Checkbox, {
        "aria-label": "替换书签",
        defaultChecked: true,
        onChange,
        onCheckedChange,
      }),
    );
    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onCheckedChange).toHaveBeenCalledWith(false);
  });
});

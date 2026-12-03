// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import AccessGateDialog from "./access-gate-dialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});

for (const theme of ["default", "fuwari"] as const) {
  describe(`${theme} access gate lifecycle`, () => {
    function setup(
      extra: Partial<ComponentProps<typeof AccessGateDialog>> = {},
    ) {
      vi.stubGlobal("__THEME_NAME__", theme);
      const trigger = document.createElement("button");
      trigger.textContent = "Open Post";
      document.body.appendChild(trigger);
      trigger.focus();
      const onOpenChange = vi.fn();
      const onSubmitPassword = vi.fn();
      const props = {
        open: false,
        mode: "password" as const,
        onOpenChange,
        onSubmitPassword,
        ...extra,
      };
      const view = render(createElement(AccessGateDialog, props));
      return { ...view, trigger, props, onOpenChange, onSubmitPassword };
    }

    it("removes closed controls, traps both tab directions, restores inert/scroll/focus after Escape", () => {
      document.body.style.overflow = "clip";
      const alreadyInert = document.createElement("div");
      alreadyInert.inert = true;
      document.body.appendChild(alreadyInert);
      const view = setup();
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
      expect(screen.queryByLabelText("access_gate_input_label")).toBeNull();
      expect(view.container.inert).not.toBe(true);
      view.rerender(
        createElement(AccessGateDialog, { ...view.props, open: true }),
      );
      const dialog = screen.getByRole("dialog", {
        name: "access_gate_title_password",
      });
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(document.activeElement).toBe(dialog);
      expect(document.body.style.overflow).toBe("hidden");
      expect(view.container.inert).toBe(true);
      expect(view.trigger.inert).toBe(true);
      const first = screen.getByRole("button", { name: "common_close" });
      const back = screen.getByRole("button", { name: "access_gate_back_btn" });
      fireEvent.keyDown(dialog, { key: "Tab" });
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(back);
      const input = screen.getByLabelText("access_gate_input_label");
      fireEvent.change(input, { target: { value: "exact secret " } });
      const submit = screen.getByRole("button", { name: "access_gate_submit" });
      first.focus();
      fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(submit);
      fireEvent.keyDown(submit, { key: "Tab" });
      expect(document.activeElement).toBe(first);
      fireEvent.submit(input.closest("form")!);
      expect(view.onSubmitPassword).toHaveBeenCalledExactlyOnceWith(
        "exact secret ",
      );
      fireEvent.keyDown(input, { key: "Escape" });
      expect(view.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
      view.rerender(createElement(AccessGateDialog, view.props));
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
      expect(screen.queryByLabelText("access_gate_input_label")).toBeNull();
      expect(document.body.style.overflow).toBe("clip");
      expect(view.container.inert).toBe(false);
      expect(alreadyInert.inert).toBe(true);
      expect(document.activeElement).toBe(view.trigger);
      expect(fireEvent.keyDown(view.trigger, { key: "Tab" })).toBe(true);
    }, 15_000);

    it.each([
      "submitting",
      "success",
    ])("keeps focus and dismissal locked while %s, then permits retry and close", (state) => {
      const view = setup();
      view.rerender(
        createElement(AccessGateDialog, { ...view.props, open: true }),
      );
      const input = screen.getByLabelText(
        "access_gate_input_label",
      ) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "secret" } });
      const props = {
        ...view.props,
        open: true,
        isSubmitting: state === "submitting",
        isSuccess: state === "success",
      };
      view.rerender(createElement(AccessGateDialog, props));
      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("aria-busy")).toBe("true");
      expect(input.disabled).toBe(true);
      expect(
        (
          screen.getByRole("button", {
            name: "common_close",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "common_close" }));
      fireEvent.keyDown(dialog, { key: "Escape" });
      fireEvent.submit(input.closest("form")!);
      expect(view.onOpenChange).not.toHaveBeenCalled();
      expect(view.onSubmitPassword).not.toHaveBeenCalled();
      fireEvent.keyDown(dialog, { key: "Tab" });
      expect(document.activeElement).toBe(dialog);
      view.rerender(
        createElement(AccessGateDialog, { ...view.props, open: true }),
      );
      expect(input.disabled).toBe(false);
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(view.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
      view.unmount();
      expect(document.activeElement).toBe(view.trigger);
      expect(document.body.style.overflow).toBe("");
    });

    it.each([
      "private",
      "login",
    ] as const)("names the %s dialog and cleans up after unmount", (mode) => {
      const view = setup({ mode, title: "Restricted Post" });
      view.rerender(
        createElement(AccessGateDialog, { ...view.props, open: true }),
      );
      const dialog = screen.getByRole("dialog", { name: "Restricted Post" });
      expect(screen.queryByLabelText("access_gate_input_label")).toBeNull();
      if (mode === "login")
        expect(
          screen
            .getByRole("link", { name: "access_gate_login_cta" })
            .getAttribute("href"),
        ).toBe("/login");
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(view.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
      view.unmount();
      expect(view.trigger.inert).toBe(false);
      expect(document.activeElement).toBe(view.trigger);
    });

    it("keeps cooldown submit disabled and clears the password on reopening", () => {
      const view = setup({ retryAfterSeconds: 10, error: "rateLimited" });
      view.rerender(
        createElement(AccessGateDialog, { ...view.props, open: true }),
      );
      const input = screen.getByLabelText(
        "access_gate_input_label",
      ) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "secret" } });
      fireEvent.submit(input.closest("form")!);
      expect(view.onSubmitPassword).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain(
        "access_gate_error_rate_limited",
      );
      view.rerender(createElement(AccessGateDialog, view.props));
      view.rerender(
        createElement(AccessGateDialog, { ...view.props, open: true }),
      );
      expect(
        (screen.getByLabelText("access_gate_input_label") as HTMLInputElement)
          .value,
      ).toBe("");
    });
  });
}

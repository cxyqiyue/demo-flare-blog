// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "../config.schema";
import { SECRET_CLEAR_SENTINEL } from "../config-secrets.schema";
import { SecretInput } from "./secret-input";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/features/config/queries", () => ({
  systemConfigQuery: {
    queryKey: ["config", "secret-input-test"],
    queryFn: () => undefined,
    enabled: false,
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: {
    settings_secret_configured_ph: () => "Configured; blank keeps it",
    settings_secret_clear_pending: () => "Clear on save",
    settings_secret_keep: () => "Keep stored value",
    settings_secret_clear: () => "Clear stored value",
  },
}));
afterEach(cleanup);
function harness(configured = true) {
  const client = new QueryClient();
  client.setQueryData(["config", "secret-input-test"], {
    configuredSecrets: [{ path: "email.password", configured }],
  });
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({
      defaultValues: { email: { password: "" } },
    });
    const props = {
      ...form,
      children: createElement(SecretInput, {
        name: "email.password",
        "aria-label": "SMTP credential",
        placeholder: "New credential",
      }),
    };
    return createElement(
      QueryClientProvider,
      { client },
      createElement(FormProvider<SystemConfig>, props),
    );
  }
  const view = render(createElement(Harness));
  return {
    ...view,
    get form() {
      return form;
    },
    client,
  };
}
describe("SecretInput explicit credential intents", () => {
  it("keeps configured value blank, toggles explicit clear and undo, never renders the marker", () => {
    const view = harness();
    const input = screen.getByLabelText("SMTP credential") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Configured; blank keeps it");
    expect(view.form.getValues("email.password")).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Clear stored value" }));
    expect(view.form.getValues("email.password")).toBe(SECRET_CLEAR_SENTINEL);
    expect(input.value).toBe("");
    expect(screen.getByRole("status").textContent).toBe("Clear on save");
    expect(view.container.innerHTML).not.toContain(SECRET_CLEAR_SENTINEL);
    fireEvent.click(screen.getByRole("button", { name: "Keep stored value" }));
    expect(view.form.getValues("email.password")).toBe("");
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("treats typed text as replacement and can restore keep without sending a saved credential", () => {
    const view = harness();
    const input = screen.getByLabelText("SMTP credential") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "new-private-value" } });
    expect(view.form.getValues("email.password")).toBe("new-private-value");
    expect(input.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Keep stored value" }));
    expect(input.value).toBe("");
    expect(view.form.getValues("email.password")).toBe("");
  });
  it("does not claim an empty slot is configured", () => {
    harness(false);
    expect(
      screen.getByLabelText("SMTP credential").getAttribute("placeholder"),
    ).toBe("New credential");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "@/features/config/config.schema";
import { SECRET_CLEAR_SENTINEL } from "@/features/config/config-secrets.schema";
import { EmailCredentialsPanel } from "./email-credentials-panel";

const theme = vi.hoisted(() => ({ isFlare: true, isFuwari: false }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@/features/config/queries", () => ({
  systemConfigQuery: {
    queryKey: ["config", "email-credentials-panel-test"],
    queryFn: () => undefined,
    enabled: false,
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: {
    settings_email_creds_server_title: () => "SMTP server",
    settings_email_creds_info_title: () => "Sender information",
    settings_email_creds_host_label: () => "Host",
    settings_email_creds_port_label: () => "Port",
    settings_email_creds_username_label: () => "Username",
    settings_email_creds_password_label: () => "Password",
    settings_email_creds_sender_name_label: () => "Sender name",
    settings_email_creds_sender_addr_label: () => "Sender address",
    settings_email_creds_host_ph: () => "SMTP host",
    settings_email_creds_port_ph: () => "SMTP port",
    settings_email_creds_username_ph: () => "SMTP username",
    settings_email_creds_password_ph: () => "SMTP password",
    settings_email_creds_sender_name_ph: () => "Sender display name",
    settings_email_creds_sender_addr_ph: () => "Sender email address",
    settings_webhook_show_secret: () => "Show secret",
    settings_webhook_hide_secret: () => "Hide secret",
    settings_secret_configured_ph: () => "Configured; blank keeps it",
    settings_secret_clear_pending: () => "Clear on save",
    settings_secret_keep: () => "Keep stored value",
    settings_secret_clear: () => "Clear stored value",
  },
}));

const fields = [
  ["Host", "host", "Host is required"],
  ["Port", "port", "Port is invalid"],
  ["Username", "username", "Username is required"],
  ["Password", "password", "Password is required"],
  ["Sender name", "senderName", "Sender name is required"],
  ["Sender address", "senderAddress", "Sender address is invalid"],
] as const;
const clients: QueryClient[] = [];

function mount({ errors = false } = {}) {
  const client = new QueryClient();
  clients.push(client);
  client.setQueryData(["config", "email-credentials-panel-test"], {
    configuredSecrets: [{ path: "email.password", configured: true }],
  });
  const onFieldChange = vi.fn();
  const onTogglePasswordVisibility = vi.fn();
  let form!: UseFormReturn<SystemConfig>;
  function Harness({ errors }: { errors: boolean }) {
    form = useForm<SystemConfig>({
      defaultValues: {
        email: {
          host: "smtp.example.test",
          port: 465,
          username: "mailer",
          password: "",
          senderName: "Blog",
          senderAddress: "blog@example.test",
        },
      },
    });
    const [showPassword, setShowPassword] = useState(false);
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>
          <EmailCredentialsPanel
            register={form.register}
            showPassword={showPassword}
            hostError={errors ? fields[0][2] : undefined}
            portError={errors ? fields[1][2] : undefined}
            usernameError={errors ? fields[2][2] : undefined}
            passwordError={errors ? fields[3][2] : undefined}
            senderNameError={errors ? fields[4][2] : undefined}
            senderAddressError={errors ? fields[5][2] : undefined}
            onFieldChange={onFieldChange}
            onTogglePasswordVisibility={() => {
              onTogglePasswordVisibility();
              setShowPassword((visible) => !visible);
            }}
          />
        </FormProvider>
      </QueryClientProvider>
    );
  }
  const view = render(<Harness errors={errors} />);
  return {
    ...view,
    get form() {
      return form;
    },
    onFieldChange,
    onTogglePasswordVisibility,
    setErrors: (errors: boolean) => view.rerender(<Harness errors={errors} />),
  };
}

beforeEach(() => {
  theme.isFlare = true;
  theme.isFuwari = false;
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("Flare email credentials accessibility", () => {
  it("associates all six labels and alert descriptions, retaining IDs as errors clear", () => {
    const view = mount({ errors: true });
    const ids = fields.map(([label, , message]) => {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      expect(input.tagName).toBe("INPUT");
      expect(input.getAttribute("aria-invalid")).toBe("true");
      const description = document.getElementById(
        input.getAttribute("aria-describedby") ?? "",
      );
      expect(description?.getAttribute("role")).toBe("alert");
      expect(description?.textContent?.trim()).toBe(`! ${message}`);
      if (input.type !== "password") {
        expect(
          screen.getByRole(input.type === "number" ? "spinbutton" : "textbox", {
            name: label,
            description: `! ${message}`,
          }),
        ).toBe(input);
      }
      expect(input.classList.contains("min-h-11")).toBe(true);
      return input.id;
    });
    expect(new Set(ids).size).toBe(6);
    expect(screen.getAllByRole("alert")).toHaveLength(6);

    view.setErrors(false);
    fields.forEach(([label], index) => {
      const input = screen.getByLabelText(label);
      expect(input.id).toBe(ids[index]);
      expect(input.getAttribute("aria-invalid")).toBe("false");
      expect(input.hasAttribute("aria-describedby")).toBe(false);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("uses distinct field and description IDs for multiple panels", () => {
    const first = mount({ errors: true });
    const second = mount({ errors: true });
    const ids: string[] = [];
    for (const [label] of fields) {
      const firstInput = within(first.container).getByLabelText(label);
      const secondInput = within(second.container).getByLabelText(label);
      expect(firstInput.id).not.toBe(secondInput.id);
      for (const input of [firstInput, secondInput]) {
        ids.push(input.id, input.getAttribute("aria-describedby") ?? "");
      }
    }
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(24);
  });

  it("retains registered changes, numeric ports, secret intents and the visibility callback", () => {
    const view = mount();
    const updates = [
      ["Host", "host", "smtp.changed.test"],
      ["Port", "port", "587"],
      ["Username", "username", "new-mailer"],
      ["Password", "password", "replacement-secret"],
      ["Sender name", "senderName", "Updated blog"],
      ["Sender address", "senderAddress", "updated@example.test"],
    ] as const;
    for (const [label, field, value] of updates) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      expect(view.form.getValues(`email.${field}`)).toBe(
        field === "port" ? Number(value) : value,
      );
    }
    expect(view.onFieldChange).toHaveBeenCalledTimes(6);

    const password = screen.getByLabelText("Password") as HTMLInputElement;
    expect(password.type).toBe("password");
    const toggle = screen.getByRole("button", { name: "Show secret" });
    expect(toggle.getAttribute("type")).toBe("button");
    expect(toggle.classList.contains("h-11")).toBe(true);
    expect(toggle.classList.contains("w-11")).toBe(true);
    expect(toggle.classList.contains("rounded-md")).toBe(true);
    fireEvent.click(toggle);
    expect(password.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide secret" }));
    expect(password.type).toBe("password");
    expect(view.onTogglePasswordVisibility).toHaveBeenCalledTimes(2);
    expect(view.form.getValues("email.password")).toBe("replacement-secret");

    fireEvent.click(screen.getByRole("button", { name: "Keep stored value" }));
    expect(view.form.getValues("email.password")).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Clear stored value" }));
    expect(view.form.getValues("email.password")).toBe(SECRET_CLEAR_SENTINEL);
    expect(password.value).toBe("");
    expect(view.container.innerHTML).not.toContain(SECRET_CLEAR_SENTINEL);
    fireEvent.click(screen.getByRole("button", { name: "Keep stored value" }));
    expect(view.form.getValues("email.password")).toBe("");
  });

  it.each(["default", "fuwari"] as const)("preserves the %s branch", (name) => {
    theme.isFlare = false;
    theme.isFuwari = name === "fuwari";
    const view = mount({ errors: true });
    const host = screen.getByLabelText(
      name === "fuwari" ? /^Host/ : "Host",
    ) as HTMLInputElement;
    expect(host.id).toBe("email-host");
    expect(host.hasAttribute("aria-invalid")).toBe(false);
    expect(host.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show secret" })).toBeNull();
    const toggle = view.container.querySelector("button.absolute");
    expect(toggle?.classList.contains("h-8")).toBe(true);
    expect(toggle?.classList.contains("w-8")).toBe(true);
    expect(
      toggle?.classList.contains(
        name === "fuwari" ? "rounded-lg" : "rounded-none",
      ),
    ).toBe(true);
    expect(
      host.classList.contains(
        name === "fuwari" ? "fuwari-text-90" : "rounded-none",
      ),
    ).toBe(true);
    fireEvent.change(host, { target: { value: "smtp.smoke.test" } });
    expect(view.form.getValues("email.host")).toBe("smtp.smoke.test");
    expect(view.onFieldChange).toHaveBeenCalledOnce();
    if (toggle) fireEvent.click(toggle);
    expect(view.onTogglePasswordVisibility).toHaveBeenCalledOnce();
    expect(
      (
        view.container.querySelector(
          '[name="email.password"]',
        ) as HTMLInputElement
      ).type,
    ).toBe("text");
  });
});

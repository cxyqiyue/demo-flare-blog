// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "@/features/config/config.schema";
import { SECRET_CLEAR_SENTINEL } from "@/features/config/config-secrets.schema";
import { EmailServiceSection } from "./email-service-section";

const theme = vi.hoisted(() => ({ isFlare: true, isFuwari: false }));
const mocks = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("@/features/config/queries", () => ({
  systemConfigQuery: {
    queryKey: ["config", "email-service-section-test"],
    queryFn: () => undefined,
    enabled: false,
  },
}));
vi.mock("@/features/config/hooks/use-settings-secrets", () => ({
  useSettingsSecrets: () => (value: string | undefined) =>
    value !== SECRET_CLEAR_SENTINEL,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));

type TestConnection = ComponentProps<
  typeof EmailServiceSection
>["testEmailConnection"];
type TestResult = Awaited<ReturnType<TestConnection>>;
const success: TestResult = { data: { success: true }, error: null };
const failure: TestResult = {
  data: null,
  error: { reason: "SEND_FAILED", message: "Local send failed" },
};
const initialEmail = {
  host: "smtp.example.test",
  port: 465,
  username: "local-mailer",
  password: "local-test-password",
  senderAddress: "sender@example.test",
  senderName: "Local sender",
};
const clients: QueryClient[] = [];

function deferred() {
  let resolve!: (value: TestResult) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<TestResult>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function mount(testEmailConnection: TestConnection, email = initialEmail) {
  const client = new QueryClient();
  client.setQueryData(["config", "email-service-section-test"], {
    configuredSecrets: [{ path: "email.password", configured: true }],
  });
  clients.push(client);
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({ defaultValues: { email } });
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>
          <EmailServiceSection testEmailConnection={testEmailConnection} />
        </FormProvider>
      </QueryClientProvider>
    );
  }
  const rendered = render(<Harness />);
  return {
    unmount: rendered.unmount,
    get form() {
      return form;
    },
  };
}

function sendButton() {
  return screen.getByRole("button", {
    name: "settings_email_test_btn_send",
  }) as HTMLButtonElement;
}

function testingButton() {
  return screen.getByRole("button", {
    name: "settings_email_test_btn_testing",
  }) as HTMLButtonElement;
}

beforeEach(() => {
  theme.isFlare = true;
  theme.isFuwari = false;
  mocks.error.mockReset();
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe.each([
  "flare",
  "default",
  "fuwari",
] as const)("%s email test state", (name) => {
  beforeEach(() => {
    theme.isFlare = name === "flare";
    theme.isFuwari = name === "fuwari";
  });

  it.each([
    "success",
    "failure",
    "rejection",
  ] as const)("keeps edited drafts busy and discards the old request's %s before retrying", async (outcome) => {
    const oldRequest = deferred();
    const newRequest = deferred();
    const test = vi
      .fn<TestConnection>()
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(newRequest.promise);
    const view = mount(test);
    fireEvent.click(sendButton());
    expect(test).toHaveBeenCalledTimes(1);
    expect(testingButton().disabled).toBe(true);

    fireEvent.change(
      screen.getByLabelText(/^settings_email_creds_host_label/),
      { target: { value: "smtp.edited.test" } },
    );
    expect(view.form.getValues("email.host")).toBe("smtp.edited.test");
    const busyButton = testingButton();
    expect(busyButton.disabled).toBe(true);
    fireEvent.click(busyButton);
    expect(test).toHaveBeenCalledTimes(1);

    await act(async () => {
      if (outcome === "rejection") {
        oldRequest.reject(new Error("Old local request failed"));
      } else {
        oldRequest.resolve(outcome === "success" ? success : failure);
      }
    });
    expect(screen.getByText("settings_email_test_status_idle")).toBeDefined();
    expect(screen.queryByText("settings_email_test_status_success")).toBeNull();
    expect(screen.queryByText("settings_email_test_status_error")).toBeNull();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(sendButton().disabled).toBe(false);
    expect(view.form.getValues("email")).toEqual({
      ...initialEmail,
      host: "smtp.edited.test",
    });

    fireEvent.click(sendButton());
    expect(test).toHaveBeenCalledTimes(2);
    expect(test.mock.calls[1][0].data).toEqual({
      ...initialEmail,
      host: "smtp.edited.test",
    });
    await act(async () => newRequest.resolve(success));
    expect(
      screen.getByText("settings_email_test_status_success"),
    ).toBeDefined();
    expect(sendButton().disabled).toBe(false);
  });

  it.each([
    "failure",
    "rejection",
  ] as const)("preserves the draft after a current %s and allows a successful retry", async (outcome) => {
    const request = deferred();
    const retry = deferred();
    const test = vi
      .fn<TestConnection>()
      .mockReturnValueOnce(request.promise)
      .mockReturnValueOnce(retry.promise);
    const view = mount(test);
    fireEvent.change(
      screen.getByLabelText(/^settings_email_creds_host_label/),
      { target: { value: "smtp.draft.test" } },
    );
    fireEvent.click(sendButton());
    await act(async () => {
      if (outcome === "rejection") {
        request.reject(new Error("Local transport failed"));
      } else {
        request.resolve(failure);
      }
    });
    expect(screen.getByText("settings_email_test_status_error")).toBeDefined();
    expect(mocks.error).toHaveBeenCalledWith(
      "settings_email_test_status_error",
      {
        description:
          outcome === "rejection"
            ? "Local transport failed"
            : "Local send failed",
      },
    );
    expect(view.form.getValues("email")).toEqual({
      ...initialEmail,
      host: "smtp.draft.test",
    });
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(sendButton());
    expect(test).toHaveBeenCalledTimes(2);
    expect(test.mock.calls[1][0]).toEqual(test.mock.calls[0][0]);
    expect(testingButton().disabled).toBe(true);
    await act(async () => retry.resolve(success));
    expect(
      screen.getByText("settings_email_test_status_success"),
    ).toBeDefined();
    expect(sendButton().disabled).toBe(false);
  });
});

describe("Flare email secret and reset invalidation", () => {
  const storedEmail = { ...initialEmail, password: "" };

  it("clears successful feedback when the stored secret is cleared", async () => {
    const test = vi.fn<TestConnection>().mockResolvedValue(success);
    const view = mount(test, storedEmail);
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(
      screen.getByText("settings_email_test_status_success"),
    ).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "settings_secret_clear" }),
    );
    expect(view.form.getValues("email.password")).toBe(SECRET_CLEAR_SENTINEL);
    expect(screen.getByText("settings_email_test_status_idle")).toBeDefined();
    expect(screen.queryByText("settings_email_test_status_success")).toBeNull();
    expect(sendButton().disabled).toBe(true);
  });

  it.each([
    "success",
    "failure",
    "rejection",
  ] as const)("ignores the old %s after clearing and keeping the stored secret", async (outcome) => {
    const request = deferred();
    const test = vi.fn<TestConnection>().mockReturnValue(request.promise);
    const view = mount(test, storedEmail);
    fireEvent.click(sendButton());
    fireEvent.click(
      screen.getByRole("button", { name: "settings_secret_clear" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "settings_secret_keep" }),
    );
    expect(view.form.getValues("email.password")).toBe("");
    expect(testingButton().disabled).toBe(true);
    fireEvent.click(testingButton());
    expect(test).toHaveBeenCalledTimes(1);
    await act(async () => {
      if (outcome === "rejection") {
        request.reject(new Error("Old secret request failed"));
      } else {
        request.resolve(outcome === "success" ? success : failure);
      }
    });
    expect(screen.getByText("settings_email_test_status_idle")).toBeDefined();
    expect(screen.queryByText("settings_email_test_status_success")).toBeNull();
    expect(screen.queryByText("settings_email_test_status_error")).toBeNull();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(sendButton().disabled).toBe(false);
    expect(view.form.getValues("email")).toEqual(storedEmail);
  });

  it("invalidates a pending result after resetting the draft away and back", async () => {
    const request = deferred();
    const view = mount(
      vi.fn<TestConnection>().mockReturnValue(request.promise),
    );
    fireEvent.click(sendButton());
    act(() => {
      view.form.reset({ email: { ...initialEmail, host: "smtp.reset.test" } });
      view.form.reset({ email: initialEmail });
    });
    expect(testingButton().disabled).toBe(true);
    await act(async () => request.resolve(success));
    expect(screen.getByText("settings_email_test_status_idle")).toBeDefined();
    expect(screen.queryByText("settings_email_test_status_success")).toBeNull();
    expect(view.form.getValues("email")).toEqual(initialEmail);
  });

  it("keeps email feedback for unrelated notification edits", async () => {
    const request = deferred();
    const view = mount(
      vi.fn<TestConnection>().mockReturnValue(request.promise),
    );
    fireEvent.click(sendButton());
    act(() => view.form.setValue("notification.user.emailEnabled", false));
    await act(async () => request.resolve(success));
    expect(
      screen.getByText("settings_email_test_status_success"),
    ).toBeDefined();
    act(() => view.form.setValue("notification.user.emailEnabled", true));
    expect(
      screen.getByText("settings_email_test_status_success"),
    ).toBeDefined();
  });

  it("suppresses a pending error toast after unmount", async () => {
    const request = deferred();
    const view = mount(
      vi.fn<TestConnection>().mockReturnValue(request.promise),
    );
    fireEvent.click(sendButton());
    view.unmount();
    await act(async () =>
      request.reject(new Error("Unmounted request failed")),
    );
    expect(mocks.error).not.toHaveBeenCalled();
  });
});

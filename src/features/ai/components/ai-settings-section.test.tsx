// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TestAiConnectionInput } from "@/features/ai/ai.schema";
import type { SystemConfig } from "@/features/config/config.schema";
import type { Result } from "@/lib/errors";
import { AiSettingsSection } from "./ai-settings-section";

const mocks = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("@/features/config/queries", () => ({
  systemConfigQuery: {
    queryKey: ["ai-settings-test", "system"],
    queryFn: async () => ({ configuredSecrets: [] }),
    enabled: false,
  },
}));

type ConnectionResult = Result<
  { success: boolean; echo: string },
  { reason: "AI_CONNECTION_FAILED"; message: string }
>;
type ConnectionOptions = { data: TestAiConnectionInput };

function deferred() {
  let resolve!: (value: ConnectionResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<ConnectionResult>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const success = (echo: string): ConnectionResult => ({
  data: { success: true, echo },
  error: null,
});
const failure = (): ConnectionResult => ({
  data: null,
  error: { reason: "AI_CONNECTION_FAILED", message: "Mock connection failed" },
});
const clients: QueryClient[] = [];

function mount(
  testAiConnection: (options: ConnectionOptions) => Promise<ConnectionResult>,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({
      defaultValues: {
        ai: {
          workersAi: { enabled: false },
          activeProviderId: "a",
          providers: [
            {
              id: "a",
              name: "Channel A",
              type: "openai-compatible",
              baseUrl: "https://a.example.test/v1",
              model: "model-a",
              apiKey: "mock-key-a",
            },
            {
              id: "b",
              name: "Channel B",
              type: "claude-compatible",
              baseUrl: "https://b.example.test/v1",
              model: "model-b",
              apiKey: "mock-key-b",
            },
          ],
        },
      },
    });
    // Subscribe to dirty state just as the settings route does.
    const { isDirty } = form.formState;
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>
          <output aria-label="draft dirty">{String(isDirty)}</output>
          <AiSettingsSection testAiConnection={testAiConnection} />
        </FormProvider>
      </QueryClientProvider>
    );
  }
  const view = render(<Harness />);
  return {
    ...view,
    get form() {
      return form;
    },
    editModel(model: string) {
      if (!view.container.querySelector('input[placeholder="gpt-4o-mini"]')) {
        fireEvent.click(
          screen.getAllByRole("button", { name: "common_expand_all" })[0],
        );
      }
      fireEvent.change(
        view.container.querySelector('input[placeholder="gpt-4o-mini"]')!,
        { target: { value: model } },
      );
    },
  };
}

function send() {
  fireEvent.click(
    screen.getByRole("button", { name: "settings_ai_test_btn_send" }),
  );
}
function select(channel: "A" | "B") {
  fireEvent.click(
    screen.getByRole("button", { name: new RegExp(`Channel ${channel}`) }),
  );
}
function expectIdle() {
  expect(screen.getByText("settings_ai_test_idle")).toBeDefined();
  expect(screen.queryByText("settings_ai_test_success")).toBeNull();
  expect(screen.queryByText("settings_ai_test_error")).toBeNull();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("__THEME_NAME__", "flare");
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
});

describe("Flare AI connection results belong to the current draft", () => {
  it.each([
    "success",
    "error",
    "reject",
  ] as const)("ignores an old %s after switching A to B, while the new request owns its result", async (outcome) => {
    const old = deferred();
    const current = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const view = mount(test);
    send();
    expect(test).toHaveBeenNthCalledWith(1, {
      data: {
        category: "third-party",
        providerId: "a",
        compatType: "openai-compatible",
        baseUrl: "https://a.example.test/v1",
        model: "model-a",
        apiKey: "mock-key-a",
      },
    });
    select("B");
    expectIdle();
    send();
    expect(test).toHaveBeenNthCalledWith(2, {
      data: {
        category: "third-party",
        providerId: "b",
        compatType: "claude-compatible",
        baseUrl: "https://b.example.test/v1",
        model: "model-b",
        apiKey: "mock-key-b",
      },
    });
    await act(async () => {
      if (outcome === "reject") old.reject(new Error("Old A rejected"));
      else
        old.resolve(outcome === "success" ? success("Old A echo") : failure());
    });
    expect(screen.getByText("settings_ai_test_testing")).toBeDefined();
    expect(screen.queryByText("Old A echo")).toBeNull();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(view.form.getValues("ai.activeProviderId")).toBe("b");
    expect(view.form.getValues("ai.providers.1.model")).toBe("model-b");
    await act(async () => current.resolve(success("Current B echo")));
    expect(screen.getByText("Current B echo")).toBeDefined();
    expect(screen.getByText("settings_ai_test_success")).toBeDefined();
  });

  it("invalidates an old request even after switching A to B to A", async () => {
    const pending = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValue(pending.promise);
    const view = mount(test);
    send();
    act(() => {
      view.form.setValue("ai.activeProviderId", "b", { shouldDirty: true });
      view.form.setValue("ai.activeProviderId", "a", { shouldDirty: true });
    });
    await act(async () => pending.resolve(success("Obsolete A echo")));
    expectIdle();
    expect(screen.queryByText("Obsolete A echo")).toBeNull();
    expect(view.form.getValues("ai.activeProviderId")).toBe("a");
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("clears a successful echo when the active model is edited", async () => {
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockResolvedValue(success("Old model echo"));
    const view = mount(test);
    await act(async () => send());
    expect(screen.getByText("Old model echo")).toBeDefined();
    view.editModel("model-a-new");
    expectIdle();
    expect(screen.queryByText("Old model echo")).toBeNull();
    expect(view.form.getValues("ai.providers.0.model")).toBe("model-a-new");
    expect(view.form.formState.isDirty).toBe(true);
  });

  it.each([
    "error",
    "reject",
  ] as const)("keeps a %s model draft for retry and ignores its earlier in-flight result", async (outcome) => {
    const obsolete = deferred();
    const failed = deferred();
    const retry = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValueOnce(obsolete.promise)
      .mockReturnValueOnce(failed.promise)
      .mockReturnValueOnce(retry.promise);
    const view = mount(test);
    send();
    view.editModel("model-a-new");
    expectIdle();
    send();
    await act(async () => obsolete.resolve(success("Obsolete model echo")));
    expect(screen.getByText("settings_ai_test_testing")).toBeDefined();
    expect(screen.queryByText("Obsolete model echo")).toBeNull();
    await act(async () => {
      if (outcome === "reject")
        failed.reject(new Error("Current model rejected"));
      else failed.resolve(failure());
    });
    expect(screen.getByText("settings_ai_test_error")).toBeDefined();
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(view.form.getValues("ai.providers.0.model")).toBe("model-a-new");
    expect(view.form.formState.isDirty).toBe(true);
    send();
    expect(test).toHaveBeenNthCalledWith(3, {
      data: {
        category: "third-party",
        providerId: "a",
        compatType: "openai-compatible",
        baseUrl: "https://a.example.test/v1",
        model: "model-a-new",
        apiKey: "mock-key-a",
      },
    });
    await act(async () => retry.resolve(success("Retried current model")));
    expect(screen.getByText("Retried current model")).toBeDefined();
    expect(view.form.getValues("ai.providers.0.model")).toBe("model-a-new");
    expect(mocks.error).toHaveBeenCalledOnce();
  });

  it("keeps the current result valid through unrelated notification and writing edits", async () => {
    const pending = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValue(pending.promise);
    const view = mount(test);
    send();
    act(() => {
      view.form.setValue("notification.user.emailEnabled", false, {
        shouldDirty: true,
      });
      view.form.setValue("ai.writingInstructions", "New writing draft", {
        shouldDirty: true,
      });
    });
    expect(screen.getByText("settings_ai_test_testing")).toBeDefined();
    await act(async () => pending.resolve(success("Still current echo")));
    expect(screen.getByText("Still current echo")).toBeDefined();
    expect(mocks.error).not.toHaveBeenCalled();
  });
});

describe("Flare AI connection request boundaries", () => {
  it("sends only one request for repeated clicks while the same draft is pending", async () => {
    const pending = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValue(pending.promise);
    mount(test);
    const button = screen.getByRole("button", {
      name: "settings_ai_test_btn_send",
    });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(test).toHaveBeenCalledOnce();
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(test).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(success("One current request")));
    expect(screen.getByText("One current request")).toBeDefined();
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not toast when an old request rejects after unmount", async () => {
    const pending = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValue(pending.promise);
    const view = mount(test);
    send();
    view.unmount();
    await act(async () =>
      pending.reject(new Error("Unmounted request failed")),
    );
    expect(test).toHaveBeenCalledOnce();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("keeps A's pending result valid while the inactive B model is edited", async () => {
    const pending = deferred();
    const test = vi
      .fn<(options: ConnectionOptions) => Promise<ConnectionResult>>()
      .mockReturnValue(pending.promise);
    const view = mount(test);
    send();
    fireEvent.click(
      screen.getAllByRole("button", { name: "common_expand_all" })[1],
    );
    fireEvent.change(
      view.container.querySelector('input[placeholder="gpt-4o-mini"]')!,
      { target: { value: "model-b-new" } },
    );
    expect(view.form.getValues("ai.activeProviderId")).toBe("a");
    expect(view.form.getValues("ai.providers.1.model")).toBe("model-b-new");
    expect(view.form.formState.isDirty).toBe(true);
    expect(screen.getByText("settings_ai_test_testing")).toBeDefined();
    await act(async () => pending.resolve(success("A is still current")));
    expect(screen.getByText("A is still current")).toBeDefined();
    expect(screen.getByText("settings_ai_test_success")).toBeDefined();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(test).toHaveBeenCalledOnce();
    expect(test).toHaveBeenCalledWith({
      data: expect.objectContaining({ providerId: "a", model: "model-a" }),
    });
  });
});

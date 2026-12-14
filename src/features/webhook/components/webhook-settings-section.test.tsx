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
import type { SystemConfig } from "@/features/config/config.schema";
import { WebhookSettingsSection } from "./webhook-settings-section";

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  test: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("sonner", () => ({ toast: mocks }));
vi.mock("@/features/webhook/hooks/use-webhook-connection", () => ({
  useWebhookConnection: () => ({
    listTelegramChats: mocks.find,
    testWebhook: mocks.test,
    isFindingChats: false,
    isTesting: false,
  }),
}));
vi.mock("@/features/config/queries", () => ({
  systemConfigQuery: {
    queryKey: ["webhook-local-config"],
    queryFn: () => ({}),
    enabled: false,
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("./webhook-doc-panel", () => ({ WebhookDocPanel: () => null }));

type Endpoint = NonNullable<
  NonNullable<SystemConfig["notification"]>["webhooks"]
>[number];
const endpoint = (
  id: string,
  type: Endpoint["type"] = "telegram",
): Endpoint => ({
  id,
  type,
  name: `Endpoint ${id}`,
  enabled: true,
  events: [],
  url: "https://local.example.test/webhook",
  secret: `local-secret-${id}`,
  botToken: `local-token-${id}`,
  chatId: "local-chat",
});
const clients: QueryClient[] = [];
function mount(endpoints = [endpoint("a")]) {
  const client = new QueryClient();
  clients.push(client);
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({
      defaultValues: { notification: { webhooks: endpoints } },
    });
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>
          <WebhookSettingsSection />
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
  };
}
function deferred() {
  let resolve!: (
    value: Array<{ id: string; name: string; type: string }>,
  ) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<
    Array<{ id: string; name: string; type: string }>
  >((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function findButton(index = 0) {
  return screen.getAllByRole("button", { name: "settings_webhook_find_chats" })[
    index
  ] as HTMLButtonElement;
}
const oldChats = [{ id: "old-chat", name: "Old bot group", type: "group" }];

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("Flare webhook lookup boundaries", () => {
  it("keeps a failed lookup draft and dirty state, blocks duplicates, and retries successfully", async () => {
    const first = deferred();
    mocks.find
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(oldChats);
    const view = mount();
    act(() =>
      view.form.setValue(
        "notification.webhooks.0.botToken",
        "edited-local-token",
        { shouldDirty: true },
      ),
    );
    act(() => {
      findButton().click();
      findButton().click();
    });
    expect(mocks.find).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getByRole("button", { name: "settings_webhook_loading_chats" })
        .hasAttribute("disabled"),
    ).toBe(true);
    await act(async () =>
      first.reject(new Error("Current local lookup failed")),
    );
    expect(mocks.error).toHaveBeenCalledWith("Current local lookup failed");
    expect(view.form.getValues("notification.webhooks.0.botToken")).toBe(
      "edited-local-token",
    );
    expect(
      view.form.getFieldState("notification.webhooks.0.botToken").isDirty,
    ).toBe(true);
    expect(findButton().disabled).toBe(false);
    await act(async () => fireEvent.click(findButton()));
    expect(mocks.find).toHaveBeenCalledTimes(2);
    expect(mocks.find.mock.calls[1][0].data.endpoint.botToken).toBe(
      "edited-local-token",
    );
    fireEvent.click(screen.getByRole("button", { name: /Old bot group/ }));
    expect(view.form.getValues("notification.webhooks.0.chatId")).toBe(
      "old-chat",
    );
  });

  it.each([
    "type",
    "reset",
    "remove",
    "unmount",
  ] as const)("ignores a pending lookup error after %s", async (action) => {
    const request = deferred();
    mocks.find.mockReturnValueOnce(request.promise);
    const view = mount();
    fireEvent.click(findButton());
    act(() => {
      if (action === "type") {
        view.form.setValue("notification.webhooks.0.type", "generic");
        view.form.setValue("notification.webhooks.0.type", "telegram");
      } else if (action === "reset") {
        view.form.reset({ notification: { webhooks: [endpoint("a")] } });
      } else if (action === "remove") {
        fireEvent.click(
          screen.getByRole("button", { name: "navigation_admin_delete" }),
        );
      } else view.unmount();
    });
    await act(async () => request.reject(new Error("Stale local failure")));
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("preserves a lookup across unrelated edits and removal of an earlier endpoint", async () => {
    const request = deferred();
    mocks.find.mockReturnValueOnce(request.promise);
    const view = mount([endpoint("a"), endpoint("b")]);
    fireEvent.click(findButton(1));
    act(() => {
      view.form.setValue(
        "notification.webhooks.1.name",
        "Edited local endpoint",
      );
      view.form.setValue("notification.webhooks.1.chatId", "edited-chat");
      view.form.setValue("notification.webhooks.1.events", [
        "friend_link.submitted",
      ]);
      view.form.setValue("notification.admin.channels.webhook", false);
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "navigation_admin_delete" })[0],
    );
    await act(async () => request.resolve(oldChats));
    expect(view.form.getValues("notification.webhooks.0.id")).toBe("b");
    expect(screen.getByRole("button", { name: /Old bot group/ })).toBeDefined();
    expect(view.form.getValues("notification.webhooks.0.chatId")).toBe(
      "edited-chat",
    );
  });

  it("does not inherit a revealed signing secret when switching to a Telegram token", () => {
    const view = mount([endpoint("a", "generic")]);
    fireEvent.click(
      screen.getByRole("button", { name: "settings_webhook_show_secret" }),
    );
    act(() => view.form.setValue("notification.webhooks.0.type", "telegram"));
    expect(
      view.container
        .querySelector('input[name="notification.webhooks.0.botToken"]')
        ?.getAttribute("type"),
    ).toBe("password");
  });
});

describe("Flare webhook endpoint draft ownership", () => {
  it("does not reveal the next endpoint secret after removing an earlier revealed endpoint", () => {
    const view = mount([endpoint("a", "generic"), endpoint("b", "generic")]);
    fireEvent.click(
      screen.getAllByRole("button", {
        name: "settings_webhook_show_secret",
      })[0],
    );
    expect(
      view.container
        .querySelector('input[name="notification.webhooks.0.secret"]')
        ?.getAttribute("type"),
    ).toBe("text");
    fireEvent.click(
      screen.getAllByRole("button", { name: "navigation_admin_delete" })[0],
    );
    expect(view.form.getValues("notification.webhooks.0.id")).toBe("b");
    expect(
      view.container
        .querySelector('input[name="notification.webhooks.0.secret"]')
        ?.getAttribute("type"),
    ).toBe("password");
    expect(view.form.getValues("notification.webhooks.0.secret")).toBe(
      "local-secret-b",
    );
  });

  it("hides completed chats after changing the bot token and returning to the original draft", async () => {
    mocks.find.mockResolvedValueOnce(oldChats);
    const view = mount();
    await act(async () => fireEvent.click(findButton()));
    expect(screen.getByRole("button", { name: /Old bot group/ })).toBeDefined();
    act(() => {
      view.form.setValue(
        "notification.webhooks.0.botToken",
        "another-local-token",
        { shouldDirty: true },
      );
      view.form.setValue("notification.webhooks.0.botToken", "local-token-a", {
        shouldDirty: true,
      });
    });
    expect(screen.queryByRole("button", { name: /Old bot group/ })).toBeNull();
    expect(view.form.getValues("notification.webhooks.0.chatId")).toBe(
      "local-chat",
    );
  });

  it.each([
    "success",
    "empty",
    "error",
  ] as const)("discards a pending lookup's %s after token changes away and back", async (outcome) => {
    const request = deferred();
    mocks.find.mockReturnValueOnce(request.promise);
    const view = mount();
    fireEvent.click(findButton());
    act(() => {
      view.form.setValue("notification.webhooks.0.botToken", "changed-token", {
        shouldDirty: true,
      });
      view.form.setValue("notification.webhooks.0.botToken", "local-token-a", {
        shouldDirty: true,
      });
    });
    await act(async () => {
      if (outcome === "error")
        request.reject(new Error("Old local lookup failed"));
      else request.resolve(outcome === "empty" ? [] : oldChats);
    });
    expect(screen.queryByRole("button", { name: /Old bot group/ })).toBeNull();
    expect(screen.queryByText("settings_webhook_chats_empty")).toBeNull();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.info).not.toHaveBeenCalled();
    expect(view.form.getValues("notification.webhooks.0.botToken")).toBe(
      "local-token-a",
    );
  });
});

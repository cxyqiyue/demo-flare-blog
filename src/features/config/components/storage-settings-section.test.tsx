// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "@/features/config/config.schema";
import { StorageSettingsSection } from "./storage-settings-section";

const mocks = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("@/features/config/api/storage.api", () => ({
  getStorageStatusFn: mocks.status,
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
const normal = {
  kv: {
    count: 120,
    limit: 900,
    autoDisabled: false,
    userDisabled: false,
    enabled: true,
  },
};
type Status = typeof normal;
const clients: QueryClient[] = [];
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({
      defaultValues: { storage: { kvEnabled: true } },
    });
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>
          <StorageSettingsSection />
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
  let resolve!: (value: Status) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Status>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function refresh() {
  return screen.getByRole("button", {
    name: "settings_storage_refresh",
  }) as HTMLButtonElement;
}
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("Flare storage refresh states", () => {
  it("shows loading without invented quota values and disables duplicate refresh while leaving preferences editable", async () => {
    const request = deferred();
    mocks.status.mockReturnValueOnce(request.promise);
    const view = mount();
    expect(screen.getByText("settings_storage_status_loading")).toBeDefined();
    expect(screen.queryByText("0 / 900")).toBeNull();
    expect(refresh().disabled).toBe(true);
    fireEvent.click(refresh());
    expect(mocks.status).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("switch", { name: "settings_storage_enable_kv" }),
    );
    expect(view.form.getValues("storage.kvEnabled")).toBe(false);
    await act(async () => request.resolve(normal));
    await screen.findByText("120 / 900");
    expect(refresh().disabled).toBe(false);
    expect(view.form.getValues("storage.kvEnabled")).toBe(false);
  });

  it("shows an initial request error and recovers through refresh without resetting the draft", async () => {
    mocks.status
      .mockRejectedValueOnce(new Error("Initial local status failed"))
      .mockResolvedValueOnce(normal);
    const view = mount();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Initial local status failed",
    );
    expect(screen.queryByText("0 / 900")).toBeNull();
    fireEvent.click(
      screen.getByRole("switch", { name: "settings_storage_enable_kv" }),
    );
    fireEvent.click(refresh());
    await screen.findByText("120 / 900");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(view.form.getValues("storage.kvEnabled")).toBe(false);
    expect(view.form.getFieldState("storage.kvEnabled").isDirty).toBe(true);
  });

  it("retains cached quota values, exposes a refetch error, and retries without duplicate pending requests", async () => {
    const request = deferred();
    mocks.status
      .mockResolvedValueOnce(normal)
      .mockReturnValueOnce(request.promise)
      .mockResolvedValueOnce({
        kv: { ...normal.kv, count: 900, enabled: false, autoDisabled: true },
      });
    const view = mount();
    await screen.findByText("120 / 900");
    act(() => {
      refresh().click();
      refresh().click();
    });
    await waitFor(() => expect(mocks.status).toHaveBeenCalledTimes(2));
    expect(refresh().disabled).toBe(true);
    expect(screen.getByText("120 / 900")).toBeDefined();
    fireEvent.click(
      screen.getByRole("switch", { name: "settings_storage_enable_kv" }),
    );
    await act(async () =>
      request.reject(new Error("Refresh local status failed")),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Refresh local status failed",
    );
    expect(screen.getByText("120 / 900")).toBeDefined();
    expect(refresh().disabled).toBe(false);
    fireEvent.click(refresh());
    await screen.findByText("900 / 900");
    expect(
      screen.getByText("settings_storage_status_auto_disabled"),
    ).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(mocks.status).toHaveBeenCalledTimes(3);
    expect(view.form.getValues("storage.kvEnabled")).toBe(false);
    expect(view.form.getFieldState("storage.kvEnabled").isDirty).toBe(true);
  });
});

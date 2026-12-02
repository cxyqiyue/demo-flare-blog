// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, type SystemConfig } from "../config.schema";
import { useSystemConfigFormSync } from "./use-system-config-form-sync";
import { useSystemSetting } from "./use-system-setting";

const api = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  saveSection: vi.fn(),
}));
vi.mock("@/features/config/api/config.api", () => ({
  updateSystemConfigFn: api.save,
  updateSystemConfigSectionFn: api.saveSection,
}));
vi.mock("@/features/config/queries", () => ({
  CONFIG_KEYS: { system: ["config", "system"], site: ["config", "site"] },
  systemConfigQuery: {
    queryKey: ["config", "system"],
    queryFn: () => api.load(),
  },
}));
vi.mock("@/features/challenge/queries", () => ({
  CHALLENGE_KEYS: { fullSiteLocked: ["challenge", "full-site-locked"] },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const loadedSettings: SystemConfig = {
  ...DEFAULT_CONFIG,
  email: { ...DEFAULT_CONFIG.email, host: "smtp.saved.example" },
};
const clients: QueryClient[] = [];
function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(
    () => {
      const setting = useSystemSetting();
      const form = useForm<SystemConfig>({ defaultValues: DEFAULT_CONFIG });
      form.register("email.host");
      const { dirtyFields, isDirty } = form.formState;
      useSystemConfigFormSync(setting.settings, form.reset);
      return { setting, form, dirtyFields, isDirty };
    },
    { wrapper },
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("useSystemSetting loaded-config protection with RHF", () => {
  it("rejects default whole-form and section saves before a failed initial load, then retries with real config", async () => {
    const initial = deferred<SystemConfig>();
    const retry = deferred<SystemConfig>();
    api.load
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(retry.promise);
    const { result } = harness();
    expect(result.current.setting.hasLoadedSettings).toBe(false);
    expect(result.current.setting.isLoading).toBe(true);
    await act(async () => {
      await expect(
        result.current.setting.saveSettings({ data: DEFAULT_CONFIG }),
      ).rejects.toThrow("has not loaded");
      await expect(
        result.current.setting.saveSettingsSection({
          data: { section: "email", data: DEFAULT_CONFIG.email! },
        }),
      ).rejects.toThrow("has not loaded");
    });
    await act(async () => {
      initial.reject(new Error("initial config unavailable"));
    });
    await waitFor(() =>
      expect(result.current.setting.error?.message).toBe(
        "initial config unavailable",
      ),
    );
    expect(result.current.setting.hasLoadedSettings).toBe(false);
    expect(result.current.setting.isLoading).toBe(false);
    await act(async () => {
      await result.current.form.handleSubmit(async (data) => {
        await expect(
          result.current.setting.saveSettingsSection({
            data: { section: "email", data: data.email! },
          }),
        ).rejects.toThrow("has not loaded");
      })();
    });
    expect(api.save).not.toHaveBeenCalled();
    expect(api.saveSection).not.toHaveBeenCalled();
    let retrying!: ReturnType<typeof result.current.setting.refetch>;
    act(() => {
      retrying = result.current.setting.refetch();
    });
    await waitFor(() => expect(result.current.setting.isFetching).toBe(true));
    await act(async () => {
      retry.resolve(loadedSettings);
      await retrying;
    });
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    expect(result.current.setting.error).toBeNull();
    expect(result.current.form.getValues("email.host")).toBe(
      "smtp.saved.example",
    );
    expect(result.current.isDirty).toBe(false);
    act(() =>
      result.current.form.setValue("email.host", "smtp.edited.example", {
        shouldDirty: true,
      }),
    );
    api.load.mockResolvedValue(loadedSettings);
    api.saveSection.mockResolvedValue(undefined);
    await act(async () => {
      await result.current.form.handleSubmit(async (data) => {
        await result.current.setting.saveSettingsSection({
          data: { section: "email", data: data.email! },
        });
      })();
    });
    expect(api.saveSection).toHaveBeenCalledOnce();
    expect(api.saveSection).toHaveBeenCalledWith({
      data: {
        section: "email",
        data: { ...loadedSettings.email, host: "smtp.edited.example" },
      },
    });
  });

  it("preserves valid settings and a newer draft after a deferred background refetch fails", async () => {
    const background = deferred<SystemConfig>();
    api.load
      .mockResolvedValueOnce(loadedSettings)
      .mockReturnValueOnce(background.promise);
    const { result } = harness();
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    act(() =>
      result.current.form.setValue("email.host", "smtp.draft.example", {
        shouldDirty: true,
      }),
    );
    let refetching!: ReturnType<typeof result.current.setting.refetch>;
    act(() => {
      refetching = result.current.setting.refetch();
    });
    await waitFor(() => expect(result.current.setting.isFetching).toBe(true));
    act(() =>
      result.current.form.setValue("email.host", "smtp.newer-draft.example", {
        shouldDirty: true,
      }),
    );
    await act(async () => {
      background.reject(new Error("background unavailable"));
      await refetching;
    });
    await waitFor(() =>
      expect(result.current.setting.error?.message).toBe(
        "background unavailable",
      ),
    );
    expect(result.current.setting.hasLoadedSettings).toBe(true);
    expect(result.current.setting.settings).toBe(loadedSettings);
    expect(result.current.setting.isLoading).toBe(false);
    expect(result.current.form.getValues("email.host")).toBe(
      "smtp.newer-draft.example",
    );
    expect(result.current.form.formState.defaultValues?.email?.host).toBe(
      "smtp.saved.example",
    );
    expect(result.current.dirtyFields.email?.host).toBe(true);
    expect(result.current.isDirty).toBe(true);
  });
});

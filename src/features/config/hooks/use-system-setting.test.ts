// @vitest-environment jsdom
import {
  defaultScheduler,
  notifyManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemSettingsDto } from "../config.dto";
import { toSystemSettingsDto } from "../config.dto";
import {
  CONFIG_SECTIONS,
  type ConfigSection,
  DEFAULT_CONFIG,
  type SystemConfig,
} from "../config.schema";
import { prepareSettingsTestInput } from "../config-draft-state";
import { useSystemConfigFormSync } from "./use-system-config-form-sync";
import { useSystemSetting } from "./use-system-setting";

const api = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));
vi.mock("@/features/config/api/config.api", () => ({
  updateSystemSettingsSectionFn: api.save,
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

const loadedSettings: SystemConfig = {
  ...DEFAULT_CONFIG,
  email: { ...DEFAULT_CONFIG.email, host: "smtp.saved.example" },
};
function snapshot(
  revisions: Partial<Record<ConfigSection, number>> = {},
  config = loadedSettings,
): SystemSettingsDto {
  return toSystemSettingsDto(
    config,
    Object.fromEntries(
      CONFIG_SECTIONS.map((section) => [section, revisions[section] ?? 0]),
    ) as SystemSettingsDto["sectionRevisions"],
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const clients: QueryClient[] = [];
function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return {
    client,
    ...renderHook(
      () => {
        const setting = useSystemSetting();
        const form = useForm<SystemConfig>({ defaultValues: DEFAULT_CONFIG });
        form.register("email.host");
        form.register("email.password");
        const { dirtyFields, isDirty } = form.formState;
        useSystemConfigFormSync(setting.settings, form.reset);
        return { setting, form, dirtyFields, isDirty };
      },
      { wrapper },
    ),
  };
}
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("settings acknowledged revisions and RHF drafts", () => {
  it("rejects default saves before successful load, then explicitly retries", async () => {
    const initial = deferred<SystemSettingsDto>();
    const retry = deferred<SystemSettingsDto>();
    api.load
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(retry.promise);
    const { result } = harness();
    await act(async () => {
      await expect(
        result.current.setting.saveSettings({ data: DEFAULT_CONFIG }),
      ).rejects.toThrow("has not loaded");
      await expect(
        result.current.setting.saveSettingsSection({
          data: { section: "email", data: {} },
        }),
      ).rejects.toThrow("has not loaded");
      initial.reject(new Error("initial unavailable"));
    });
    await waitFor(() =>
      expect(result.current.setting.error?.message).toBe("initial unavailable"),
    );
    expect(result.current.setting.hasLoadedSettings).toBe(false);
    let loading!: ReturnType<typeof result.current.setting.refetch>;
    act(() => {
      loading = result.current.setting.refetch();
    });
    await act(async () => {
      retry.resolve(snapshot());
      await loading;
    });
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    expect(result.current.form.getValues("email.host")).toBe(
      "smtp.saved.example",
    );
    expect(result.current.isDirty).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
  });

  it("sends explicit replacement outside the redacted data and caches only receipt", async () => {
    api.load.mockResolvedValue(snapshot());
    const { result, client } = harness();
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    const receipt = snapshot({ email: 1 });
    api.save.mockResolvedValue({ success: true, settings: receipt });
    await act(async () => {
      await result.current.setting.saveSettingsSection({
        data: {
          section: "email",
          data: { ...loadedSettings.email, password: "typed-private-value" },
        },
      });
    });
    expect(api.save).toHaveBeenCalledWith({
      data: expect.objectContaining({
        section: "email",
        expectedRevision: 0,
        data: expect.objectContaining({ password: "" }),
        secrets: expect.arrayContaining([
          {
            path: "email.password",
            providerId: undefined,
            providerType: undefined,
            action: "replace",
            value: "typed-private-value",
          },
        ]),
      }),
    });
    expect(
      JSON.stringify(client.getQueryData(["config", "system"])),
    ).not.toContain("typed-private-value");
    expect(result.current.setting.sectionRevisions?.email).toBe(1);
  });

  it("keeps dirty values and old revision after a newer background snapshot and a conflict", async () => {
    api.load.mockResolvedValue(snapshot());
    const { result, client } = harness();
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    act(() =>
      result.current.form.setValue("email.host", "smtp.draft.example", {
        shouldDirty: true,
      }),
    );
    await act(async () => {
      client.setQueryData(["config", "system"], snapshot({ email: 4 }));
    });
    expect(result.current.form.getValues("email.host")).toBe(
      "smtp.draft.example",
    );
    api.save.mockRejectedValue(new Error("CONFIG_SECTION_CONFLICT"));
    await act(async () => {
      await expect(
        result.current.setting.saveSettingsSection({
          data: {
            section: "email",
            data: result.current.form.getValues("email")!,
          },
        }),
      ).rejects.toThrow("CONFIG_SECTION_CONFLICT");
    });
    expect(api.save.mock.calls[0][0].data.expectedRevision).toBe(0);
    expect(result.current.form.getValues("email.host")).toBe(
      "smtp.draft.example",
    );
    expect(result.current.isDirty).toBe(true);
    expect(
      prepareSettingsTestInput(client, "email", { email: {} }).expectedRevision,
    ).toBe(0);
  });

  it("advances only the saved section and atomically acknowledged notification flags", async () => {
    api.load.mockResolvedValue(snapshot({ email: 2, notification: 3 }));
    const { result, client } = harness();
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    api.save.mockResolvedValue({
      success: true,
      settings: snapshot({ email: 3, notification: 4, site: 9 }),
    });
    const emailNotifications = {
      admin: { channels: { email: false } },
      user: { emailEnabled: false },
    };
    await act(async () => {
      await result.current.setting.saveSettingsSection({
        data: {
          section: "email",
          data: loadedSettings.email!,
          emailNotifications,
        },
      });
    });
    expect(api.save.mock.calls[0][0].data).toMatchObject({
      expectedRevision: 2,
      expectedNotificationRevision: 3,
      emailNotifications,
    });
    expect(result.current.setting.sectionRevisions).toMatchObject({
      email: 3,
      notification: 4,
      site: 0,
    });
    expect(
      prepareSettingsTestInput(client, "notification", { notification: {} })
        .expectedRevision,
    ).toBe(4);
  });

  it("publishes reload revisions after the query has already rendered its result", async () => {
    const queryFinished = deferred<void>();
    const releaseReceipt = deferred<void>();
    const queryRefetch = QueryObserver.prototype.refetch;
    const refetchSpy = vi
      .spyOn(QueryObserver.prototype, "refetch")
      .mockImplementation(async function (this: QueryObserver, options) {
        const receipt = await queryRefetch.call(this, options);
        queryFinished.resolve();
        await releaseReceipt.promise;
        return receipt;
      });
    notifyManager.setScheduler((callback) => callback());
    try {
      api.load.mockResolvedValue(snapshot());
      const { result, client } = harness();
      await waitFor(() =>
        expect(result.current.setting.hasLoadedSettings).toBe(true),
      );
      act(() =>
        result.current.form.setValue("email.host", "newer-draft", {
          shouldDirty: true,
        }),
      );
      api.load.mockResolvedValue(snapshot({ email: 5 }));
      let reloading!: ReturnType<typeof result.current.setting.refetch>;
      act(() => {
        reloading = result.current.setting.refetch();
      });
      await act(async () => {
        await queryFinished.promise;
      });
      // Flush the query notification before allowing the hook to acknowledge it.
      await waitFor(() =>
        expect(
          result.current.setting.settingsSnapshot?.sectionRevisions.email,
        ).toBe(5),
      );
      expect(result.current.setting.sectionRevisions?.email).toBe(0);
      expect(
        prepareSettingsTestInput(client, "email", { email: {} })
          .expectedRevision,
      ).toBe(0);
      await act(async () => {
        releaseReceipt.resolve();
        await reloading;
      });
      expect(result.current.setting.sectionRevisions?.email).toBe(5);
      expect(
        prepareSettingsTestInput(client, "email", { email: {} })
          .expectedRevision,
      ).toBe(5);
      expect(result.current.form.getValues("email.host")).toBe("newer-draft");
      expect(result.current.isDirty).toBe(true);
    } finally {
      releaseReceipt.resolve();
      refetchSpy.mockRestore();
      notifyManager.setScheduler(defaultScheduler);
    }
  });

  it("rebases only an explicit successful reload and preserves drafts on reload failure", async () => {
    api.load.mockResolvedValue(snapshot());
    const { result, client } = harness();
    await waitFor(() =>
      expect(result.current.setting.hasLoadedSettings).toBe(true),
    );
    act(() =>
      result.current.form.setValue("email.host", "newer-draft", {
        shouldDirty: true,
      }),
    );
    await act(async () => {
      client.setQueryData(["config", "system"], snapshot({ email: 4 }));
    });
    api.load.mockRejectedValueOnce(new Error("background unavailable"));
    await act(async () => {
      await result.current.setting.refetch();
    });
    expect(result.current.setting.hasLoadedSettings).toBe(true);
    expect(result.current.form.getValues("email.host")).toBe("newer-draft");
    expect(result.current.setting.sectionRevisions?.email).toBe(0);
    api.load.mockResolvedValue(snapshot({ email: 5 }));
    await act(async () => {
      await result.current.setting.refetch();
    });
    expect(result.current.setting.sectionRevisions?.email).toBe(5);
    expect(result.current.form.getValues("email.host")).toBe("newer-draft");
  });
});

// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { useFormContext } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONFIG,
  type SystemConfig,
} from "@/features/config/config.schema";
import { Route } from "@/routes/admin/settings/index";

type SaveReceipt = { success: true; settings: { config: SystemConfig } };

const mocks = vi.hoisted(() => ({
  settings: undefined as SystemConfig | undefined,
  hasLoadedSettings: false,
  isLoading: false,
  isFetching: false,
  theme: "default",
  search: {} as { section?: string },
  blocked: false,
  save: vi.fn(),
  navigate: vi.fn(),
  refetch: vi.fn(),
  proceed: vi.fn(),
  shouldBlock: undefined as (() => boolean) | undefined,
  readDraft: undefined as (() => SystemConfig) | undefined,
  changeDraft: undefined as
    | ((name: "site.title" | "email.apiKey", value: string) => void)
    | undefined,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => mocks.search,
    useNavigate: () => mocks.navigate,
  }),
  useBlocker: ({ shouldBlockFn }: { shouldBlockFn: () => boolean }) => {
    mocks.shouldBlock = shouldBlockFn;
    return {
      proceed: mocks.proceed,
      reset: vi.fn(),
      status: mocks.blocked ? "blocked" : "idle",
    };
  },
}));
vi.mock("@/features/config/hooks/use-system-setting", () => ({
  useSystemSetting: () => ({
    settings: mocks.settings,
    hasLoadedSettings: mocks.hasLoadedSettings,
    isLoading: mocks.isLoading,
    isFetching: mocks.isFetching,
    saveSettingsSection: mocks.save,
    refetch: mocks.refetch,
  }),
}));
vi.mock("@/lib/auth/route-guards", () => ({ requireSuperAdminRoute: vi.fn() }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return mocks.theme === "flare";
  },
  get isFuwari() {
    return mocks.theme === "fuwari";
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/ui/confirmation-modal", () => ({
  default: ({
    isOpen,
    onConfirm,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
  }) =>
    isOpen
      ? createElement(
          "button",
          { type: "button", onClick: onConfirm },
          "save and leave",
        )
      : null,
}));
vi.mock("@/features/theme/themes/flare/components/admin/page", () => ({
  FlareAdminHeader: ({ actions }: { actions: ReactNode }) =>
    createElement("header", null, actions),
  FlareAdminPanel: ({ children }: { children: ReactNode }) =>
    createElement("section", null, children),
}));
vi.mock("@/features/config/components/site-settings-section", () => ({
  SiteSettingsSection: () => {
    const { register, getValues, setValue } = useFormContext<SystemConfig>();
    mocks.readDraft = getValues;
    mocks.changeDraft = (name, value) =>
      setValue(name, value, { shouldDirty: true });
    return createElement("input", {
      ...register("site.title"),
      "aria-label": "site title",
    });
  },
}));
vi.mock("@/features/config/components/settings-skeleton", () => ({
  SectionSkeleton: () => null,
  FuwariSectionSkeleton: () => null,
}));
vi.mock("@/features/config/components/storage-settings-section", () => ({
  StorageSettingsSection: () => null,
}));
vi.mock("@/features/config/components/maintenance-section", () => ({
  MaintenanceSection: () => null,
}));
vi.mock("@/features/ai/components/ai-settings-section", () => ({
  AiSettingsSection: () => null,
}));
vi.mock("@/features/ai/hooks/use-ai-connection", () => ({
  useAiConnection: () => ({ testAiConnection: vi.fn() }),
}));
vi.mock("@/features/challenge/components/challenge-settings-section", () => ({
  ChallengeSettingsSection: () => null,
}));
vi.mock(
  "@/features/cloudflare-usage/components/cloudflare-usage-settings-section",
  () => ({ CloudflareAnalyticsSettingsSection: () => null }),
);
vi.mock("@/features/email/components/email-service-section", () => ({
  EmailServiceSection: () => {
    const { register, getValues, setValue } = useFormContext<SystemConfig>();
    mocks.readDraft = getValues;
    mocks.changeDraft = (name, value) =>
      setValue(name, value, { shouldDirty: true });
    return createElement("input", {
      ...register("email.apiKey"),
      "aria-label": "email key",
    });
  },
}));
vi.mock("@/features/email/hooks/use-email-connection", () => ({
  useEmailConnection: () => ({ testEmailConnection: vi.fn() }),
}));
vi.mock(
  "@/features/image-hosting/components/image-hosting-settings-section",
  () => ({ ImageHostingSettingsSection: () => null }),
);
vi.mock("@/features/image-hosting/hooks/use-image-hosting-connection", () => ({
  useImageHostingConnection: () => ({ testImageHostingConnection: vi.fn() }),
}));
vi.mock("@/features/oauth-clients/components/oauth-clients-section", () => ({
  OAuthClientsSection: () => null,
}));
vi.mock(
  "@/features/subscription/components/subscription-settings-section",
  () => ({ SubscriptionSettingsSection: () => null }),
);
vi.mock("@/features/webhook/components/webhook-settings-section", () => ({
  WebhookSettingsSection: () => null,
}));
vi.mock(
  "@/features/wechat-verify/components/wechat-verify-settings-section",
  () => ({ WechatVerifySettingsSection: () => null }),
);

const Component = Route.options.component!;
const loadedSettings: SystemConfig = {
  ...DEFAULT_CONFIG,
  site: { ...DEFAULT_CONFIG.site, title: "Loaded server title" },
};

function deferredReceipt() {
  let resolve!: (receipt: SaveReceipt) => void;
  const promise = new Promise<SaveReceipt>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.settings = undefined;
  mocks.hasLoadedSettings = false;
  mocks.isLoading = false;
  mocks.isFetching = false;
  mocks.theme = "default";
  mocks.search = {};
  mocks.blocked = false;
  mocks.shouldBlock = undefined;
  mocks.readDraft = undefined;
  mocks.changeDraft = undefined;
  mocks.save.mockImplementation(
    async ({
      data,
    }: {
      data: { section: keyof SystemConfig; data: unknown };
    }) => ({
      success: true,
      settings: {
        config: {
          ...mocks.settings,
          [data.section]: data.data,
        },
      },
    }),
  );
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("system settings route initial load safety", () => {
  it.each([
    "default",
    "flare",
    "fuwari",
  ])("shows retry without editable defaults or save-and-leave in %s", async (theme) => {
    mocks.theme = theme;
    mocks.blocked = true;
    let resolve!: () => void;
    const retry = new Promise<void>((yes) => {
      resolve = yes;
    });
    mocks.refetch.mockReturnValue(retry);
    const view = render(createElement(Component));
    expect(view.getByRole("alert")).toBeDefined();
    expect(view.queryByRole("textbox")).toBeNull();
    expect(view.container.querySelector("form")).toBeNull();
    expect(view.queryByText("save and leave")).toBeNull();
    expect(mocks.shouldBlock?.()).toBe(false);
    fireEvent.click(view.getByRole("button", { name: "error_retry" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
    mocks.isFetching = true;
    view.rerender(createElement(Component));
    expect(
      (
        view.getByRole("button", {
          name: "error_retrying",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await act(async () => {
      resolve();
      await retry;
    });
    mocks.settings = loadedSettings;
    mocks.hasLoadedSettings = true;
    mocks.isFetching = false;
    mocks.blocked = false;
    view.rerender(createElement(Component));
    const input = view.getByRole("textbox", {
      name: "site title",
    }) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("Loaded server title"));
    fireEvent.change(input, { target: { value: "Edited after retry" } });
    expect(mocks.shouldBlock?.()).toBe(true);
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save).toHaveBeenCalledWith({
      data: {
        section: "site",
        data: expect.objectContaining({ title: "Edited after retry" }),
      },
    });
    await waitFor(() => expect(mocks.shouldBlock?.()).toBe(false));
  });

  it("keeps the same RHF draft and allows save-and-leave after a background failure", async () => {
    mocks.settings = loadedSettings;
    mocks.hasLoadedSettings = true;
    mocks.theme = "flare";
    const view = render(createElement(Component));
    const input = view.getByRole("textbox", {
      name: "site title",
    }) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("Loaded server title"));
    fireEvent.change(input, { target: { value: "Unsaved current draft" } });
    mocks.isFetching = true;
    view.rerender(createElement(Component));
    fireEvent.change(input, {
      target: { value: "Newer draft during background request" },
    });
    mocks.isFetching = false;
    // React Query keeps its valid data when a background refetch fails.
    mocks.blocked = true;
    view.rerender(createElement(Component));
    expect(view.getByRole("textbox", { name: "site title" })).toBe(input);
    expect(input.value).toBe("Newer draft during background request");
    expect(view.queryByRole("alert")).toBeNull();
    fireEvent.click(view.getByText("save and leave"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save).toHaveBeenCalledWith({
      data: {
        section: "site",
        data: expect.objectContaining({
          title: "Newer draft during background request",
        }),
      },
    });
    await waitFor(() => expect(mocks.proceed).toHaveBeenCalledOnce());
  });
});

describe("settings section deep links", () => {
  it.each([
    "default",
    "fuwari",
    "flare",
  ])("honors the Agent Skill CTA and browser search changes in %s", (theme) => {
    mocks.theme = theme;
    mocks.settings = loadedSettings;
    mocks.hasLoadedSettings = true;
    mocks.search = { section: "agent-skill" };
    const view = render(createElement(Component));
    expect(
      view
        .getByRole("tab", { name: /automation_settings_skill_tab/ })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(view.queryByRole("textbox", { name: "site title" })).toBeNull();
    mocks.search = { section: "site" };
    view.rerender(createElement(Component));
    expect(view.getByRole("textbox", { name: "site title" })).toBeDefined();
    fireEvent.click(
      view.getByRole("tab", { name: /automation_settings_skill_tab/ }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith({
      search: expect.any(Function),
    });
    const update = mocks.navigate.mock.calls.at(-1)?.[0].search;
    expect(update({ section: "site" })).toEqual({ section: "agent-skill" });
  });
});

describe("Flare settings section acknowledgements", () => {
  it("keeps another section dirty after saving the current section", async () => {
    mocks.settings = loadedSettings;
    mocks.hasLoadedSettings = true;
    mocks.theme = "flare";
    const pending = deferredReceipt();
    mocks.save.mockReturnValue(pending.promise);
    const view = render(createElement(Component));
    const input = view.getByRole("textbox", { name: "site title" });
    fireEvent.change(input, { target: { value: "Saved site title" } });
    act(() => mocks.changeDraft?.("email.apiKey", "unsaved-test-key"));
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    await waitFor(() => {
      const saveButtons = view.getAllByRole("button", {
        name: "settings_btn_saving",
      });
      expect(saveButtons).toHaveLength(2);
      expect(
        saveButtons.every((button) => (button as HTMLButtonElement).disabled),
      ).toBe(true);
    });
    await act(async () => {
      pending.resolve({
        success: true,
        settings: {
          config: {
            ...loadedSettings,
            site: { ...loadedSettings.site, title: "Saved site title" },
          },
        },
      });
      await pending.promise;
    });
    await waitFor(() =>
      expect(mocks.readDraft?.().site?.title).toBe("Saved site title"),
    );
    expect(mocks.readDraft?.().email?.apiKey).toBe("unsaved-test-key");
    expect(mocks.shouldBlock?.()).toBe(true);
  });

  it.each([
    ["replacement", "replacement-test-key"],
    ["clear", "\u0000"],
  ])("clears the acknowledged %s intent from the form", async (_label, value) => {
    mocks.settings = loadedSettings;
    mocks.hasLoadedSettings = true;
    mocks.theme = "flare";
    mocks.search = { section: "email" };
    const pending = deferredReceipt();
    mocks.save.mockReturnValue(pending.promise);
    const view = render(createElement(Component));
    act(() => mocks.changeDraft?.("email.apiKey", value));
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    await act(async () => {
      pending.resolve({
        success: true,
        settings: {
          config: {
            ...loadedSettings,
            email: { ...loadedSettings.email, apiKey: "" },
          },
        },
      });
      await pending.promise;
    });
    await waitFor(() => expect(mocks.readDraft?.().email?.apiKey).toBe(""));
    expect(mocks.shouldBlock?.()).toBe(false);
    expect(
      (view.getByRole("textbox", { name: "email key" }) as HTMLInputElement)
        .value,
    ).toBe("");
  });

  it("keeps a newer secret draft and blocks leaving after its earlier save succeeds", async () => {
    mocks.settings = loadedSettings;
    mocks.hasLoadedSettings = true;
    mocks.theme = "flare";
    mocks.search = { section: "email" };
    mocks.blocked = true;
    const pending = deferredReceipt();
    mocks.save.mockReturnValue(pending.promise);
    const view = render(createElement(Component));
    const input = view.getByRole("textbox", { name: "email key" });
    fireEvent.change(input, { target: { value: "submitted-test-key" } });
    fireEvent.click(view.getByText("save and leave"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    fireEvent.change(input, { target: { value: "newer-test-key" } });
    await act(async () => {
      pending.resolve({
        success: true,
        settings: {
          config: {
            ...loadedSettings,
            email: { ...loadedSettings.email, apiKey: "" },
          },
        },
      });
      await pending.promise;
    });
    await waitFor(() =>
      expect(mocks.readDraft?.().email?.apiKey).toBe("newer-test-key"),
    );
    expect(mocks.shouldBlock?.()).toBe(true);
    expect(mocks.proceed).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSectionConflictError } from "../config-secrets.schema";
import { getSystemConfigFn, updateSystemSettingsSectionFn } from "./config.api";
import { resolveSettingsTestConfig } from "./settings-test-config";

const service = vi.hoisted(() => ({
  raw: vi.fn(),
  settings: vi.fn(),
  update: vi.fn(),
  resolve: vi.fn(),
  status: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler:
        (handler: (input: { context: object; data?: unknown }) => unknown) =>
        (input: { data?: unknown } = {}) =>
          handler({ context: {}, data: input.data }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  setResponseStatus: service.status,
}));
vi.mock("@/lib/middlewares", () => ({
  adminMiddleware: {},
  superAdminMiddleware: {},
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: service.raw,
  getSystemSettings: service.settings,
  updateSystemSettingsSection: service.update,
  resolveSettingsTestConfig: service.resolve,
}));
vi.mock("@/paraglide/messages", () => ({ m: {} }));

beforeEach(() => vi.resetAllMocks());
describe("settings browser API boundaries", () => {
  it("keeps the legacy getter shape while sourcing only redacted settings", async () => {
    const config = { email: { password: "" } };
    service.raw.mockResolvedValue({
      email: { password: "stored-private-value" },
    });
    service.settings.mockResolvedValue({
      config,
      configuredSecrets: [{ path: "email.password", configured: true }],
    });
    expect(await getSystemConfigFn()).toEqual(config);
    expect(service.raw).not.toHaveBeenCalled();
  });

  it("returns HTTP 409 for a section save conflict", async () => {
    const conflict = new ConfigSectionConflictError("site");
    service.update.mockRejectedValue(conflict);
    await expect(
      updateSystemSettingsSectionFn({
        data: { section: "site", data: {}, expectedRevision: 0, secrets: [] },
      }),
    ).rejects.toBe(conflict);
    expect(service.status).toHaveBeenCalledWith(409);
  });

  it("returns HTTP 409 for a saved-credential connection test conflict", async () => {
    const conflict = new ConfigSectionConflictError("email");
    service.resolve.mockRejectedValue(conflict);
    const context = {} as Parameters<typeof resolveSettingsTestConfig>[0];
    await expect(
      resolveSettingsTestConfig(context, "email", { email: {} }, 0, []),
    ).rejects.toBe(conflict);
    expect(service.status).toHaveBeenCalledWith(409);
  });

  it("preserves non-conflict failures without misreporting HTTP conflict", async () => {
    const error = new Error("CONFIG_SECRET_PROVIDER_CHANGED");
    service.resolve.mockRejectedValue(error);
    const context = {} as Parameters<typeof resolveSettingsTestConfig>[0];
    await expect(
      resolveSettingsTestConfig(context, "email", { email: {} }, 0, []),
    ).rejects.toBe(error);
    expect(service.status).not.toHaveBeenCalled();
  });
});

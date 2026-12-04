import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SystemConfigTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import {
  type ConfigSection,
  DEFAULT_CONFIG,
  type SystemConfig,
  type UpdateSystemSettingsSectionInput,
} from "./config.schema";
import { buildConfigSecretActions } from "./config-secrets";
import * as ConfigRepo from "./data/config.data";
import * as ConfigService from "./service/config.service";

const effects = vi.hoisted(() => ({
  bump: vi.fn(async () => undefined),
  purge: vi.fn(async () => undefined),
  enable: vi.fn(async () => undefined),
  disable: vi.fn(async () => undefined),
}));
vi.mock("@/features/cache/cache.service", () => ({
  bumpVersion: effects.bump,
}));
vi.mock("@/lib/invalidate", () => ({ purgeSiteCDNCache: effects.purge }));
vi.mock("@/features/cache/kv-write-guard", () => ({
  enableKv: effects.enable,
  disableKv: effects.disable,
}));

let storage: ReturnType<typeof createNodeD1> | undefined;
afterEach(() => {
  storage?.close();
  storage = undefined;
  vi.clearAllMocks();
});
function setup() {
  storage = createNodeD1();
  // D1 serializes batches. The local adapter awaits each statement, so guard
  // its transaction boundary while allowing competing readers/CAS snapshots.
  const runBatch = storage.binding.batch.bind(storage.binding);
  let pending: Promise<unknown> = Promise.resolve();
  storage.binding.batch = ((statements: D1PreparedStatement[]) => {
    const operation = pending.then(() => runBatch(statements));
    pending = operation.catch(() => undefined);
    return operation;
  }) as D1Database["batch"];
  return {
    db: storage.db,
    env: {} as Env,
    executionCtx: {} as ExecutionContext,
  };
}

function strictInput(
  section: ConfigSection,
  config: SystemConfig,
  expectedRevision = 0,
): UpdateSystemSettingsSectionInput {
  const prepared = buildConfigSecretActions(config, section);
  return {
    section,
    data: prepared.config[section],
    secrets: prepared.secrets,
    expectedRevision,
  } as UpdateSystemSettingsSectionInput;
}

describe("config durable concurrency", () => {
  it.each([
    "full",
    "section",
  ] as const)("persists normalized SMTP credentials after %s secret actions without recreating legacy apiKey", async (method) => {
    const context = setup();
    const email = {
      host: "smtp.resend.com",
      port: 465,
      username: "resend",
      password: "test-smtp-password",
      senderName: "Test Sender",
      senderAddress: "sender@example.test",
    };
    if (method === "full") {
      await ConfigService.updateSystemConfig(context, {
        ...DEFAULT_CONFIG,
        email: {
          apiKey: email.password,
          senderName: email.senderName,
          senderAddress: email.senderAddress,
        },
      });
    } else {
      await ConfigService.updateSystemSettingsSection(
        context,
        strictInput("email", { email }),
      );
    }
    expect((await ConfigRepo.getSystemConfig(context.db))?.email).toEqual(
      email,
    );
    expect(
      (await ConfigRepo.getSystemConfig(context.db))?.email,
    ).not.toHaveProperty("apiKey");

    const snapshot = await ConfigService.getSystemSettings(context);
    await ConfigService.updateSystemSettingsSection(context, {
      section: "email",
      data: snapshot.config.email!,
      expectedRevision: snapshot.sectionRevisions.email,
      secrets: [{ path: "email.password", action: "clear" }],
    });
    expect((await ConfigRepo.getSystemConfig(context.db))?.email).toEqual({
      ...email,
      password: "",
    });
  });

  it("returns one conflict for simultaneous same-section snapshots without overwriting the winner", async () => {
    const context = setup();
    const results = await Promise.allSettled([
      ConfigService.updateSystemSettingsSection(
        context,
        strictInput("site", { site: { title: "Writer A" } }),
      ),
      ConfigService.updateSystemSettingsSection(
        context,
        strictInput("site", { site: { title: "Writer B" } }),
      ),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const failed = results.find(
      (result) => result.status === "rejected",
    ) as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({
      status: 409,
      code: "CONFIG_SECTION_CONFLICT",
      section: "site",
    });
    const snapshot = await ConfigService.getSystemSettings(context);
    expect(snapshot.sectionRevisions.site).toBe(1);
    expect(snapshot.sectionRevisions.email).toBe(0);
    expect(["Writer A", "Writer B"]).toContain(snapshot.config.site?.title);
  });

  it("merges different-section snapshots through singleton CAS and advances only each saved section", async () => {
    const context = setup();
    await Promise.all([
      ConfigService.updateSystemSettingsSection(
        context,
        strictInput("site", { site: { title: "Saved site" } }),
      ),
      ConfigService.updateSystemSettingsSection(
        context,
        strictInput("storage", { storage: { kvEnabled: false } }),
      ),
    ]);
    const snapshot = await ConfigService.getSystemSettings(context);
    expect(snapshot.config.site?.title).toBe("Saved site");
    expect(snapshot.config.storage?.kvEnabled).toBe(false);
    expect(snapshot.sectionRevisions).toMatchObject({
      site: 1,
      storage: 1,
      email: 0,
      notification: 0,
    });
    expect(await context.db.select().from(SystemConfigTable)).toHaveLength(1);
  });

  it("checks and advances notification revision atomically for coupled email flags", async () => {
    const context = setup();
    const notifications = {
      admin: { channels: { email: false } },
      user: { emailEnabled: false },
    };
    const email = {
      ...strictInput("email", { email: { host: "smtp.test" } }),
      section: "email" as const,
      data: { host: "smtp.test" },
      emailNotifications: notifications,
      expectedNotificationRevision: 0,
    };
    await ConfigService.updateSystemSettingsSection(context, email);
    let snapshot = await ConfigService.getSystemSettings(context);
    expect(snapshot.sectionRevisions).toMatchObject({
      email: 1,
      notification: 1,
    });
    expect(snapshot.config.notification?.admin?.channels).toEqual({
      email: false,
      webhook: true,
    });
    await ConfigService.updateSystemSettingsSection(
      context,
      strictInput(
        "notification",
        {
          notification: {
            ...snapshot.config.notification,
            user: { emailEnabled: true },
          },
        },
        1,
      ),
    );
    await expect(
      ConfigService.updateSystemSettingsSection(context, {
        ...email,
        expectedRevision: 1,
        expectedNotificationRevision: 1,
      }),
    ).rejects.toMatchObject({ status: 409, section: "notification" });
    snapshot = await ConfigService.getSystemSettings(context);
    expect(snapshot.sectionRevisions.email).toBe(1);
    expect(snapshot.config.notification?.user?.emailEnabled).toBe(true);
  });

  it("resolves saved connection credentials only at the acknowledged revision and identity", async () => {
    const context = setup();
    await ConfigService.updateSystemSettingsSection(
      context,
      strictInput("email", {
        email: {
          host: "smtp.test",
          port: 465,
          username: "sender",
          password: "stored-password",
        },
      }),
    );
    const snapshot = await ConfigService.getSystemSettings(context);
    expect(JSON.stringify(snapshot)).not.toContain("stored-password");
    const prepared = buildConfigSecretActions(
      { email: snapshot.config.email },
      "email",
    );
    const resolved = await ConfigService.resolveSettingsTestConfig(
      context,
      "email",
      prepared.config,
      1,
      prepared.secrets,
    );
    expect(resolved.email?.password).toBe("stored-password");
    await expect(
      ConfigService.resolveSettingsTestConfig(
        context,
        "email",
        prepared.config,
        0,
        prepared.secrets,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      ConfigService.resolveSettingsTestConfig(
        context,
        "email",
        { email: { ...prepared.config.email, host: "different.test" } },
        1,
        prepared.secrets,
      ),
    ).rejects.toThrow("CONFIG_SECRET_PROVIDER_CHANGED");
  });

  it("commits config references in the same source batch and leaves pins unchanged on stale writes", async () => {
    const context = setup();
    await ConfigService.updateSystemSettingsSection(
      context,
      strictInput("site", {
        site: {
          title: "Reference",
          theme: { flare: { avatar: "/images/config-pinned.png" } },
        },
      }),
    );
    const before = await context.db.all(
      sql`SELECT source_type, source_id, provider, key FROM media_references WHERE source_type = 'config'`,
    );
    expect(before).toContainEqual(
      expect.objectContaining({
        source_id: "global",
        key: "config-pinned.png",
      }),
    );
    await expect(
      ConfigService.updateSystemSettingsSection(
        context,
        strictInput("site", {
          site: {
            title: "stale",
            theme: { flare: { avatar: "/images/stale.png" } },
          },
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await context.db.all(
        sql`SELECT source_type, source_id, provider, key FROM media_references WHERE source_type = 'config'`,
      ),
    ).toEqual(before);
  });
  it("reads the D1 authority after warm reads when optional KV is disabled or unavailable", async () => {
    const context = setup();
    const otherColo = { ...context, env: {} as Env };
    const warm = await ConfigService.getSystemConfig(context);
    await ConfigService.getSystemConfig(otherColo);
    effects.bump.mockRejectedValue(new Error("KV unavailable"));
    await ConfigService.updateSystemConfigSection(context, {
      section: "storage",
      data: { kvEnabled: false },
    });
    await ConfigService.updateSystemConfigSection(context, {
      section: "site",
      data: { title: "Authoritative title" },
    });
    expect((await ConfigService.getSystemConfig(context)).site?.title).toBe(
      "Authoritative title",
    );
    expect((await ConfigService.getSystemConfig(otherColo)).site?.title).toBe(
      "Authoritative title",
    );
    expect(
      (await ConfigService.getSystemConfig(otherColo)).storage?.kvEnabled,
    ).toBe(false);
    expect(warm.site?.title).not.toBe("Authoritative title");
    expect(effects.bump).not.toHaveBeenCalled();
  });

  it("round-trips every Cloudflare threshold through section saves and authority reads", async () => {
    const context = setup();
    const thresholds = {
      workersRequestsPct: 11,
      workersCpuPct: 12,
      d1RowsReadPct: 13,
      r2StoragePct: 14,
      kvReadPct: 15,
      kvWritePct: 16,
      kvStoragePct: 17,
      queuesMessagesPct: 18,
      workflowsInvocationsPct: 19,
      workersAiPct: 20,
      durableObjectsRequestsPct: 21,
    };
    await ConfigService.updateSystemConfigSection(context, {
      section: "cloudflareAnalytics",
      data: { alert: { thresholds } },
    });
    expect(
      (await ConfigService.getSystemConfig(context)).cloudflareAnalytics?.alert
        ?.thresholds,
    ).toEqual(thresholds);
    await ConfigService.updateSystemConfigSection(context, {
      section: "site",
      data: { title: "Unrelated section save" },
    });
    expect(
      (await ConfigService.getSystemConfig(context)).cloudflareAnalytics?.alert
        ?.thresholds,
    ).toEqual(thresholds);
  });
  it("keeps both sections and enforces singleton during concurrent first saves", async () => {
    const context = setup();
    await Promise.all([
      ConfigService.updateSystemConfigSection(context, {
        section: "subscription",
        data: { allUserNotifyEnabled: true },
      }),
      ConfigService.updateSystemConfigSection(context, {
        section: "storage",
        data: { kvEnabled: false },
      }),
    ]);
    const rows = await context.db.select().from(SystemConfigTable);
    expect(rows).toHaveLength(1);
    expect(rows[0].version).toBe(2);
    expect(rows[0].configJson?.subscription?.allUserNotifyEnabled).toBe(true);
    expect(rows[0].configJson?.storage?.kvEnabled).toBe(false);
    await expect(
      context.db
        .insert(SystemConfigTable)
        .values({ configJson: DEFAULT_CONFIG }),
    ).rejects.toThrow();
  });

  it("retries a failed CDN purge on the identical payload", async () => {
    const context = setup();
    effects.purge.mockRejectedValueOnce(new Error("CDN offline"));
    const input = { section: "site" as const, data: { title: "Changed site" } };
    await expect(
      ConfigService.updateSystemConfigSection(context, input),
    ).rejects.toThrow("CDN offline");
    let [row] = await context.db.select().from(SystemConfigTable);
    expect(row.cdnPurgeGeneration).toBe(1);
    expect(row.cdnPurgeCompletedGeneration).toBe(0);
    await ConfigService.updateSystemConfigSection(context, input);
    [row] = await context.db.select().from(SystemConfigTable);
    expect(effects.purge).toHaveBeenCalledTimes(2);
    expect(row.cdnPurgeCompletedGeneration).toBe(1);
  });

  it("does not acknowledge a newer invalidation when an old purge finishes", async () => {
    const context = setup();
    const a = await ConfigRepo.mutateSystemConfig(context.db, () => ({
      config: DEFAULT_CONFIG,
      purgeCdn: true,
    }));
    const b = await ConfigRepo.mutateSystemConfig(context.db, () => ({
      config: DEFAULT_CONFIG,
      purgeCdn: true,
    }));
    await ConfigRepo.markCdnPurgeCompleted(context.db, a.purgeGeneration);
    const [row] = await context.db.select().from(SystemConfigTable);
    expect(row.cdnPurgeGeneration).toBe(b.purgeGeneration);
    expect(row.cdnPurgeCompletedGeneration).toBe(0);
  });

  it("converges KV preference when an old disable finishes after a newer enable", async () => {
    const context = setup();
    let finishDisable!: () => void;
    let enteredDisable!: () => void;
    const entered = new Promise<void>((resolve) => {
      enteredDisable = resolve;
    });
    effects.disable.mockImplementationOnce(async () => {
      enteredDisable();
      await new Promise<void>((resolve) => {
        finishDisable = resolve;
      });
    });
    const older = ConfigService.updateSystemConfigSection(context, {
      section: "storage",
      data: { kvEnabled: false },
    });
    await entered;
    await ConfigService.updateSystemConfigSection(context, {
      section: "storage",
      data: { kvEnabled: true },
    });
    finishDisable();
    await older;
    expect(effects.enable).toHaveBeenCalledTimes(2);
    expect(
      (await ConfigRepo.getSystemConfig(context.db))?.storage?.kvEnabled,
    ).toBe(true);
  });
});

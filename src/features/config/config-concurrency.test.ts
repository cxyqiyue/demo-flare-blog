import { afterEach, describe, expect, it, vi } from "vitest";
import { SystemConfigTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import { DEFAULT_CONFIG } from "./config.schema";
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
  return {
    db: storage.db,
    env: {} as Env,
    executionCtx: {} as ExecutionContext,
  };
}

describe("config durable concurrency", () => {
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KvRateLimitStateTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import {
  enableKv,
  getKvWriteState,
  guardedKvPut,
  KV_WRITE_SAFE_LIMIT,
} from "./kv-write-guard";

let storage: ReturnType<typeof createNodeD1>;
let env: Env;
const put = vi.fn();
beforeEach(() => {
  storage = createNodeD1();
  env = { DB: storage.binding, KV: { put } } as unknown as Env;
  put.mockReset().mockResolvedValue(undefined);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T23:59:59Z"));
});
afterEach(() => {
  storage.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seed(count: number, date = "2026-12-03", autoDisabled = false) {
  await storage.db.insert(KvRateLimitStateTable).values({
    id: 1,
    dailyWriteCount: count,
    lastWriteDate: date,
    autoDisabled,
  });
}

describe("KV daily atomic reservations", () => {
  it("caps concurrent writes at the safety limit without losing increments", async () => {
    await seed(KV_WRITE_SAFE_LIMIT - 10);
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, n) =>
        guardedKvPut(env, `key-${n}`, "value"),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(put).toHaveBeenCalledTimes(10);
    expect(await getKvWriteState(env)).toMatchObject({
      allowed: false,
      count: KV_WRITE_SAFE_LIMIT,
      autoDisabled: true,
    });
  });

  it("returns the reset state immediately on the first read after UTC midnight", async () => {
    await seed(900, "2026-12-02", true);
    expect(await getKvWriteState(env)).toMatchObject({
      allowed: true,
      count: 0,
      autoDisabled: false,
    });
    expect(await guardedKvPut(env, "fresh", "v")).toBe(true);
    expect(await getKvWriteState(env)).toMatchObject({ count: 1 });
  });

  it("does not let an old-day failure disable or count against the new day", async () => {
    let rejectPut!: (error: Error) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    put.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectPut = reject;
          entered();
        }),
    );
    const pending = guardedKvPut(env, "old", "v");
    await started;
    vi.setSystemTime(new Date("2026-12-04T00:00:01Z"));
    expect(await getKvWriteState(env)).toMatchObject({
      count: 0,
      autoDisabled: false,
    });
    rejectPut(new Error("quota exceeded"));
    expect(await pending).toBe(false);
    expect(await guardedKvPut(env, "new", "v")).toBe(true);
    expect(await getKvWriteState(env)).toMatchObject({
      count: 1,
      allowed: true,
      autoDisabled: false,
    });
  });

  it("keeps uncertain reservations and cannot reset the budget by toggling KV", async () => {
    await seed(899);
    put.mockRejectedValueOnce(new Error("connection reset after upload"));
    expect(await guardedKvPut(env, "uncertain", "v")).toBe(false);
    await enableKv(env);
    expect(await guardedKvPut(env, "again", "v")).toBe(false);
    expect(await getKvWriteState(env)).toMatchObject({
      count: 900,
      autoDisabled: true,
    });
  });

  it("does not use unmetered KV when D1 is unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = {
      DB: {
        prepare() {
          throw new Error("offline");
        },
      },
      KV: { put },
    } as unknown as Env;
    expect(await guardedKvPut(broken, "key", "v")).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });
});

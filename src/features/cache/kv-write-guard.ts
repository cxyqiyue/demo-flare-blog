import { and, eq, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { KvRateLimitStateTable, StorageLogTable } from "@/lib/db/schema";

/** Reserve attempts in D1 before touching optional KV. Failed/uncertain puts
 * retain their reservation: the provider may already have metered the write. */
export const KV_WRITE_SAFE_LIMIT = 900;

export async function isKvEnabledByConfig(env: Env): Promise<boolean> {
  try {
    const row = await getDb(env).query.SystemConfigTable.findFirst({
      columns: { configJson: true },
    });
    return row?.configJson?.storage?.kvEnabled ?? true;
  } catch (error) {
    report("read storage config failed", error);
    return false;
  }
}

export interface KvWriteDecision {
  allowed: boolean;
  count: number;
  autoDisabled: boolean;
  userDisabled: boolean;
}

async function readCurrentState(env: Env, day: string) {
  const db = getDb(env);
  await db
    .insert(KvRateLimitStateTable)
    .values({
      id: 1,
      dailyWriteCount: 0,
      lastWriteDate: day,
      autoDisabled: false,
    })
    .onConflictDoNothing()
    .run();
  // The date predicate makes concurrent midnight resets idempotent. An old
  // request cannot reset a newer day's count back to yesterday.
  const restored = await db
    .update(KvRateLimitStateTable)
    .set({
      dailyWriteCount: 0,
      autoDisabled: false,
      lastWriteDate: day,
      restoredAt: new Date(),
    })
    .where(
      and(
        eq(KvRateLimitStateTable.id, 1),
        lt(KvRateLimitStateTable.lastWriteDate, day),
      ),
    )
    .returning();
  if (restored.length)
    await logStorageEvent(env, "kv_auto_restored", { date: day });
  return db.query.KvRateLimitStateTable.findFirst({
    where: eq(KvRateLimitStateTable.id, 1),
  });
}

export async function getKvWriteState(env: Env): Promise<KvWriteDecision> {
  const day = todayUtc();
  const userDisabled = !(await isKvEnabledByConfig(env));
  try {
    const row = await readCurrentState(env, day);
    if (!row || row.lastWriteDate !== day) throw new Error("KV day changed");
    return {
      allowed:
        !userDisabled &&
        !row.autoDisabled &&
        row.dailyWriteCount < KV_WRITE_SAFE_LIMIT,
      count: row.dailyWriteCount,
      autoDisabled: row.autoDisabled,
      userDisabled,
    };
  } catch (error) {
    report("read kv rate limit state failed", error);
    return { allowed: false, count: 0, autoDisabled: true, userDisabled };
  }
}

export async function guardedKvPut(
  env: Env,
  key: string,
  value: string | ArrayBuffer | Uint8Array,
  options?: KVNamespacePutOptions,
): Promise<boolean> {
  if (!(await isKvEnabledByConfig(env))) return false;
  const day = todayUtc();
  let count: number;
  try {
    await readCurrentState(env, day);
    // One conditional UPDATE both reserves and increments; no stale read can
    // overwrite another request's count or exceed the daily safety limit.
    const [reserved] = await getDb(env)
      .update(KvRateLimitStateTable)
      .set({
        dailyWriteCount: sql`${KvRateLimitStateTable.dailyWriteCount} + 1`,
        autoDisabled: sql`${KvRateLimitStateTable.dailyWriteCount} + 1 >= ${KV_WRITE_SAFE_LIMIT}`,
      })
      .where(
        and(
          eq(KvRateLimitStateTable.id, 1),
          eq(KvRateLimitStateTable.lastWriteDate, day),
          eq(KvRateLimitStateTable.autoDisabled, false),
          lt(KvRateLimitStateTable.dailyWriteCount, KV_WRITE_SAFE_LIMIT),
        ),
      )
      .returning();
    if (!reserved) return false;
    count = reserved.dailyWriteCount;
  } catch (error) {
    report("kv write reservation failed", error);
    return false;
  }
  if (count === KV_WRITE_SAFE_LIMIT) {
    await logStorageEvent(env, "kv_auto_disabled", {
      count,
      limit: KV_WRITE_SAFE_LIMIT,
    });
  }
  try {
    await env.KV.put(key, value, options);
    return true;
  } catch (error) {
    if (isRateLimitError(error)) {
      // A completion from yesterday cannot disable the newly restored day.
      await getDb(env)
        .update(KvRateLimitStateTable)
        .set({ autoDisabled: true })
        .where(
          and(
            eq(KvRateLimitStateTable.id, 1),
            eq(KvRateLimitStateTable.lastWriteDate, day),
          ),
        )
        .run()
        .catch((failure) => report("set auto disabled failed", failure));
    }
    return false;
  }
}

export async function guardedKvDelete(env: Env, key: string): Promise<boolean> {
  try {
    await env.KV.delete(key);
    return true;
  } catch (error) {
    report("cache delete failed", error);
    return false;
  }
}

export async function enableKv(env: Env): Promise<void> {
  const day = todayUtc();
  try {
    await readCurrentState(env, day);
    // Toggling the preference must not create a fresh same-day quota budget.
    await getDb(env)
      .update(KvRateLimitStateTable)
      .set({
        autoDisabled: sql`${KvRateLimitStateTable.dailyWriteCount} >= ${KV_WRITE_SAFE_LIMIT}`,
        restoredAt: new Date(),
      })
      .where(
        and(
          eq(KvRateLimitStateTable.id, 1),
          eq(KvRateLimitStateTable.lastWriteDate, day),
        ),
      )
      .run();
  } catch (error) {
    report("enable kv state update failed", error);
  }
  await logStorageEvent(env, "kv_manual_enabled", {});
}

export async function disableKv(env: Env): Promise<void> {
  await logStorageEvent(env, "kv_manual_disabled", {});
}

export async function logStorageEvent(
  env: Env,
  event: string,
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    await getDb(env)
      .insert(StorageLogTable)
      .values({
        event,
        detailJson: detail ? JSON.stringify(detail) : null,
      });
  } catch (error) {
    report("storage log write failed", error);
  }
}

function report(message: string, error: unknown) {
  console.error(
    JSON.stringify({
      message,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

export function todayUtc(): string {
  return new Date().toISOString().split("T")[0];
}

function isRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const status =
    error && typeof error === "object" && "status" in error
      ? Number(error.status)
      : 0;
  return (
    status === 429 ||
    status === 403 ||
    /rate limit|quota|1000|exceeded/i.test(message)
  );
}

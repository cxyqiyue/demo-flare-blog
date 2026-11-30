import { and, eq, lt } from "drizzle-orm";
import type { SystemConfig } from "@/features/config/config.schema";
import { SystemConfigTable } from "@/lib/db/schema";

export interface SystemConfigMutation {
  config: SystemConfig;
  /** Schedule a retryable CDN purge as part of the same config write. */
  purgeCdn?: boolean;
}

export interface SystemConfigMutationResult {
  previous: SystemConfig | null;
  config: SystemConfig;
  purgeGeneration: number;
  purgePending: boolean;
}

const MAX_CONFIG_CAS_ATTEMPTS = 8;

export async function getSystemConfig(db: DB): Promise<SystemConfig | null> {
  const row = await db.query.SystemConfigTable.findFirst();
  return row?.configJson ?? null;
}

/**
 * Atomically mutate the singleton config using an optimistic version check.
 * The mutator is rerun against the latest committed value after a conflict,
 * so independent section saves cannot overwrite each other.
 */
export async function mutateSystemConfig(
  db: DB,
  mutate: (current: SystemConfig | null) => SystemConfigMutation,
): Promise<SystemConfigMutationResult> {
  for (let attempt = 0; attempt < MAX_CONFIG_CAS_ATTEMPTS; attempt += 1) {
    const existing = await db.query.SystemConfigTable.findFirst();
    const previous = existing?.configJson ?? null;
    const mutation = mutate(previous);
    const version = (existing?.version ?? 0) + 1;
    const purgeGeneration =
      (existing?.cdnPurgeGeneration ?? 0) + (mutation.purgeCdn ? 1 : 0);
    const completedGeneration = existing?.cdnPurgeCompletedGeneration ?? 0;

    if (existing) {
      const [updated] = await db
        .update(SystemConfigTable)
        .set({
          configJson: mutation.config,
          version,
          cdnPurgeGeneration: purgeGeneration,
        })
        .where(
          and(
            eq(SystemConfigTable.id, existing.id),
            eq(SystemConfigTable.version, existing.version),
          ),
        )
        .returning({ id: SystemConfigTable.id });

      if (!updated) continue;
    } else {
      const [inserted] = await db
        .insert(SystemConfigTable)
        .values({
          configJson: mutation.config,
          version,
          cdnPurgeGeneration: purgeGeneration,
          cdnPurgeCompletedGeneration: completedGeneration,
        })
        .onConflictDoNothing()
        .returning({ id: SystemConfigTable.id });
      if (!inserted) continue;
    }

    return {
      previous,
      config: mutation.config,
      purgeGeneration,
      purgePending: purgeGeneration > completedGeneration,
    };
  }

  throw new Error("System config changed too frequently; retry the save.");
}

export async function upsertSystemConfig(
  db: DB,
  data: SystemConfig,
): Promise<void> {
  await mutateSystemConfig(db, () => ({ config: data }));
}

/** Complete only the purge generation that was actually purged. */
export async function markCdnPurgeCompleted(
  db: DB,
  generation: number,
): Promise<void> {
  if (generation <= 0) return;
  const existing = await db.query.SystemConfigTable.findFirst();
  if (!existing) return;

  await db
    .update(SystemConfigTable)
    .set({ cdnPurgeCompletedGeneration: generation })
    .where(
      and(
        eq(SystemConfigTable.id, existing.id),
        eq(SystemConfigTable.cdnPurgeGeneration, generation),
        lt(SystemConfigTable.cdnPurgeCompletedGeneration, generation),
      ),
    );
}

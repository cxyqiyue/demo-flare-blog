import { and, eq, lt, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import {
  CONFIG_SECTIONS,
  type ConfigSection,
  type ConfigSectionRevisions,
  type SystemConfig,
} from "@/features/config/config.schema";
import { buildMediaReferenceWrite } from "@/features/media/data/media-references.data";
import { SystemConfigTable } from "@/lib/db/schema/config.table";

export interface SystemConfigMutation {
  config: SystemConfig;
  /** Increment these sections even when a save keeps their values unchanged. */
  changedSections?: readonly ConfigSection[];
  /** Schedule a retryable CDN purge as part of the same config write. */
  purgeCdn?: boolean;
}
export interface SystemConfigMutationResult {
  previous: SystemConfig | null;
  config: SystemConfig;
  sectionRevisions: ConfigSectionRevisions;
  purgeGeneration: number;
  purgePending: boolean;
}
const MAX_CONFIG_CAS_ATTEMPTS = 8;
export function normalizeSectionRevisions(
  revisions: Partial<ConfigSectionRevisions> | null | undefined,
): ConfigSectionRevisions {
  return Object.fromEntries(
    CONFIG_SECTIONS.map((section) => [
      section,
      Number.isSafeInteger(revisions?.[section]) &&
      (revisions?.[section] ?? -1) >= 0
        ? revisions?.[section]
        : 0,
    ]),
  ) as ConfigSectionRevisions;
}
export async function getSystemConfigState(db: DB) {
  const row = await db.query.SystemConfigTable.findFirst();
  return {
    config: row?.configJson ?? null,
    sectionRevisions: normalizeSectionRevisions(row?.sectionRevisions),
  };
}
export async function getSystemConfig(db: DB): Promise<SystemConfig | null> {
  const row = await db.query.SystemConfigTable.findFirst();
  return row?.configJson ?? null;
}
/** Rerun the mutation against the latest committed value after a global CAS conflict. */
export async function mutateSystemConfig(
  db: DB,
  mutate: (
    current: SystemConfig | null,
    revisions: ConfigSectionRevisions,
  ) => SystemConfigMutation,
  ownOrigins: readonly string[] = [],
): Promise<SystemConfigMutationResult> {
  for (let attempt = 0; attempt < MAX_CONFIG_CAS_ATTEMPTS; attempt += 1) {
    const existing = await db.query.SystemConfigTable.findFirst();
    const previous = existing?.configJson ?? null;
    const revisions = normalizeSectionRevisions(existing?.sectionRevisions);
    const mutation = mutate(previous, revisions);
    const changedSections =
      mutation.changedSections ??
      CONFIG_SECTIONS.filter(
        (section) =>
          JSON.stringify(previous?.[section]) !==
          JSON.stringify(mutation.config[section]),
      );
    const sectionRevisions = { ...revisions };
    for (const section of new Set(changedSections))
      sectionRevisions[section] += 1;
    const version = (existing?.version ?? 0) + 1;
    const purgeGeneration =
      (existing?.cdnPurgeGeneration ?? 0) + (mutation.purgeCdn ? 1 : 0);
    const completedGeneration = existing?.cdnPurgeCompletedGeneration ?? 0;
    const sourceGuard = existing
      ? sql`EXISTS (SELECT 1 FROM ${SystemConfigTable} WHERE ${SystemConfigTable.id} = ${existing.id} AND ${SystemConfigTable.version} = ${existing.version})`
      : sql`NOT EXISTS (SELECT 1 FROM ${SystemConfigTable})`;
    const media = await buildMediaReferenceWrite(db, {
      sourceType: "config",
      sourceId: "global",
      documents: [mutation.config],
      guard: sourceGuard,
      ownOrigins,
    });
    const guard = and(sourceGuard, ...media.guards)!;
    const write = existing
      ? db
          .update(SystemConfigTable)
          .set({
            configJson: mutation.config,
            sectionRevisions,
            version,
            cdnPurgeGeneration: purgeGeneration,
          })
          .where(and(eq(SystemConfigTable.id, existing.id), guard))
          .returning({ id: SystemConfigTable.id })
      : db
          .insert(SystemConfigTable)
          .select(sql`
          SELECT NULL, ${JSON.stringify(mutation.config)}, ${version}, ${JSON.stringify(sectionRevisions)}, ${purgeGeneration}, ${completedGeneration}, unixepoch()
          WHERE ${guard}
        `)
          .onConflictDoNothing()
          .returning({ id: SystemConfigTable.id });
    // References precede the source write, with the same CAS and tombstone
    // guards. A stale writer can neither remove nor introduce reference pins.
    const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [write];
    statements.unshift(...media.statements);
    const results = await db.batch(statements);
    const written = results[results.length - 1] as unknown as { id: number }[];
    if (!written.length) {
      const current = await db.query.SystemConfigTable.findFirst();
      if ((current?.version ?? 0) === (existing?.version ?? 0))
        throw new Error("MEDIA_DELETE_RESERVED");
      continue;
    }
    return {
      previous,
      config: mutation.config,
      sectionRevisions,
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

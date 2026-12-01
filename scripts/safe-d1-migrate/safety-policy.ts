export type MigrationTarget = "local" | "remote";

/** Remote traffic cannot be quiesced by this script, so restoring it is manual. */
export function shouldRestoreMigrationSnapshot(
  target: MigrationTarget,
  autoRollback: boolean,
  migrationStarted: boolean,
): boolean {
  return target === "local" && autoRollback && migrationStarted;
}

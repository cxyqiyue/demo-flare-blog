import type { SystemConfig } from "../config.schema";
import { configSecretSlots, secretReferenceKey } from "../config-secrets";

function copySavedPath(
  baseline: unknown,
  submitted: unknown,
  path: readonly string[],
): unknown {
  const [key, ...rest] = path;
  if (!key) return submitted;
  const previous =
    baseline && typeof baseline === "object"
      ? (baseline as Record<string, unknown>)
      : {};
  const next =
    submitted && typeof submitted === "object"
      ? (submitted as Record<string, unknown>)
      : {};
  return { ...previous, [key]: copySavedPath(previous[key], next[key], rest) };
}

export function formSaveState<T extends object>(submitted: T, current: T) {
  const defaults = { ...submitted };
  const edits = (Object.keys(current) as Array<keyof T>)
    .filter(
      (key) => JSON.stringify(current[key]) !== JSON.stringify(defaults[key]),
    )
    .map((key) => [key, current[key]] as const);
  return { defaults, edits, shouldProceed: edits.length === 0 };
}

/** Keep edits made elsewhere, or while a section's save request was pending. */
export function sectionSaveState<T extends object>(
  baseline: T,
  submitted: T,
  current: T,
  section: keyof T,
  savedPaths: readonly string[] = [],
  confirmed?: T,
) {
  const acknowledged = confirmed ?? submitted;
  const defaults = { ...baseline, [section]: acknowledged[section] };
  const edited = confirmed ? structuredClone(current) : current;
  if (confirmed) {
    const submittedSlots = new Map(
      configSecretSlots(submitted as SystemConfig).map((slot) => [
        secretReferenceKey(slot),
        slot,
      ]),
    );
    const confirmedSlots = new Map(
      configSecretSlots(confirmed as SystemConfig).map((slot) => [
        secretReferenceKey(slot),
        slot,
      ]),
    );
    for (const slot of configSecretSlots(edited as SystemConfig)) {
      if (!slot.path.startsWith(`${String(section)}.`)) continue;
      const previous = submittedSlots.get(secretReferenceKey(slot));
      const receipt = confirmedSlots.get(secretReferenceKey(slot));
      if (
        previous &&
        receipt &&
        slot.value !== receipt.value &&
        slot.value === previous.value &&
        slot.identity === previous.identity
      )
        slot.set(receipt.value);
    }
  }
  for (const path of savedPaths) {
    const [root, ...segments] = path.split(".");
    if (!root) continue;
    const key = root as keyof T;
    Object.assign(defaults, {
      [key]: copySavedPath(defaults[key], acknowledged[key], segments),
    });
  }
  const edits = (Object.keys(edited) as Array<keyof T>)
    .filter(
      (key) => JSON.stringify(edited[key]) !== JSON.stringify(defaults[key]),
    )
    .map((key) => [key, edited[key]] as const);
  return { defaults, edits };
}

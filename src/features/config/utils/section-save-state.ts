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
) {
  const defaults = { ...baseline, [section]: submitted[section] };
  for (const path of savedPaths) {
    const [root, ...segments] = path.split(".");
    if (!root) continue;
    const key = root as keyof T;
    Object.assign(defaults, {
      [key]: copySavedPath(defaults[key], submitted[key], segments),
    });
  }
  const edits = (Object.keys(current) as Array<keyof T>)
    .filter(
      (key) => JSON.stringify(current[key]) !== JSON.stringify(defaults[key]),
    )
    .map((key) => [key, current[key]] as const);
  return { defaults, edits };
}

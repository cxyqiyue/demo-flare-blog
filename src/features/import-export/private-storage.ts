/** Task archives share R2 with Media but are only readable through authenticated task APIs. */
export function isPrivateTaskStorageKey(key: string): boolean {
  return key.startsWith("exports/") || key.startsWith("imports/");
}

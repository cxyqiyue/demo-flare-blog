/** Validate both new templates and legacy stored values before opening them. */
export function buildSearchEngineUrl(
  template: string,
  query: string,
): string | null {
  const value = template.trim();
  if (!value.includes("{query}") || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value.replaceAll("{query}", encodeURIComponent(query)));
    return (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname
      ? url.href
      : null;
  } catch {
    return null;
  }
}

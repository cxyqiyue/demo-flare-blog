function hasControlCharacters(value: string) {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

/** Image locations are stored/rendered, never fetched by the Agent API. */
export function isSafeMomentImage(value: string): boolean {
  if (
    !value ||
    value.length > 2000 ||
    hasControlCharacters(value) ||
    /[\s\\]/.test(value)
  )
    return false;
  if (value.startsWith("/")) {
    if (!value.startsWith("/images/") || /[?#]/.test(value)) return false;
    const parts = value.slice("/images/".length).split("/");
    if (!parts.length || parts.some((part) => !part)) return false;
    try {
      const decoded = parts.map((part) => decodeURIComponent(part));
      // Reject encoded separators, nested encoding and traversal before URL normalization.
      if (
        decoded.some(
          (part) =>
            part === "." ||
            part === ".." ||
            hasControlCharacters(part) ||
            /[\\/%?#]/.test(part),
        )
      )
        return false;
      return !["exports", "imports"].includes(decoded[0].toLowerCase());
    } catch {
      return false;
    }
  }
  try {
    const url = new URL(value);
    return (
      /^https?:\/\//i.test(value) &&
      ["https:", "http:"].includes(url.protocol) &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

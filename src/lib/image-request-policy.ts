import { createContext, useContext } from "react";

/** The current request origin, supplied by the router on both SSR and hydration. */
export const ImageRequestOriginContext = createContext<string | undefined>(
  undefined,
);

function isAmbiguousSource(source: string): boolean {
  if (/[\t\r\n]/.test(source)) return true;
  const raw = source.trim();
  // Reject backslashes and malformed forms.
  if (raw.includes("\\")) return true;
  // Space-prefixed protocol-relative URL is ambiguous.
  if (source !== raw && raw.startsWith("//")) return true;
  return false;
}

/** Keep same-origin media semantics; send only origin to cross-origin HTTPS hosts. */
export function getImageReferrerPolicy(
  source: string,
  requestOrigin?: string,
): ReferrerPolicy {
  try {
    if (isAmbiguousSource(source)) return "no-referrer";
    if (requestOrigin) {
      const origin = new URL(requestOrigin);
      if (!/^https?:$/.test(origin.protocol)) return "no-referrer";
      const target = new URL(source, origin);
      // strict-origin-when-cross-origin: full referrer for same-origin,
      // origin-only for cross-origin HTTPS (no path leak), none on downgrade.
      return /^https?:$/.test(target.protocol)
        ? "strict-origin-when-cross-origin"
        : "no-referrer";
    }
    // Outside the application provider, only unambiguous relative URLs are local.
    // Never consult window here: SSR and the first client render must agree.
    const raw = source.trim();
    const isRelativeLocal =
      !/^[a-z][a-z\d+.-]*:/i.test(raw) && !raw.startsWith("//");
    if (isRelativeLocal) return "strict-origin-when-cross-origin";
    // Absolute/protocol-relative http(s) URLs: without a trusted origin we can't
    // prove same-origin, but strict-origin-when-cross-origin only sends origin
    // (no path) cross-origin and avoids breaking hotlink-protected hosts.
    const absolute = parseAbsoluteHttpUrl(raw);
    return absolute ? "strict-origin-when-cross-origin" : "no-referrer";
  } catch {
    return "no-referrer";
  }
}

function parseAbsoluteHttpUrl(value: string): URL | null {
  try {
    const url = value.startsWith("//")
      ? new URL("https:" + value)
      : new URL(value);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

export function useImageReferrerPolicy(source: string): ReferrerPolicy {
  return getImageReferrerPolicy(source, useContext(ImageRequestOriginContext));
}

import { createContext, useContext } from "react";

/** The current request origin, supplied by the router on both SSR and hydration. */
export const ImageRequestOriginContext = createContext<string | undefined>(
  undefined,
);

/** Keep same-origin media semantics without leaking the page to foreign hosts. */
export function getImageReferrerPolicy(
  source: string,
  requestOrigin?: string,
): ReferrerPolicy {
  try {
    if (requestOrigin) {
      const origin = new URL(requestOrigin);
      if (!/^https?:$/.test(origin.protocol)) return "no-referrer";
      const target = new URL(source, origin);
      return /^https?:$/.test(target.protocol) &&
        target.origin === origin.origin
        ? "strict-origin-when-cross-origin"
        : "no-referrer";
    }
    // Outside the application provider, only unambiguous relative URLs are local.
    // Never consult window here: SSR and the first client render must agree.
    const normalized = source.trim().replace(/\t|\r|\n/g, "");
    return !/^[a-z][a-z\d+.-]*:/i.test(normalized) &&
      !/^[\\/]{2}/.test(normalized)
      ? "strict-origin-when-cross-origin"
      : "no-referrer";
  } catch {
    return "no-referrer";
  }
}

export function useImageReferrerPolicy(source: string): ReferrerPolicy {
  return getImageReferrerPolicy(source, useContext(ImageRequestOriginContext));
}

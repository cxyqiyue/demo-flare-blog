import {
  collectManagedMediaReferences,
  directMediaUrlKey,
  type ManagedMediaReference,
  mediaIdentityKey,
  normalizeMediaIdentity,
  parseManagedMediaUrl,
  replaceMediaUrlReferences,
} from "./post-media-access";

export type MediaReferenceSourceType =
  | "post"
  | "revision"
  | "moment"
  | "config"
  | "avatar"
  | "about";

export interface CollectedMediaReference {
  provider: string;
  key: string;
  urlKey: string | null;
}

/** Raw legacy JSON can have escaped slashes/entities. Decode JSON before URL discovery. */
export function normalizeReferenceDocuments(
  documents: readonly unknown[],
): unknown[] {
  const visit = (value: unknown, depth: number): unknown => {
    if (depth > 64) throw new Error("MEDIA_REFERENCE_DOCUMENT_TOO_DEEP");
    if (typeof value === "string" && /^[\s]*[[{]/.test(value)) {
      try {
        return visit(JSON.parse(value), depth + 1);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "MEDIA_REFERENCE_DOCUMENT_TOO_DEEP"
        )
          throw error;
      }
    }
    if (Array.isArray(value))
      return value.map((item) => visit(item, depth + 1));
    if (value !== null && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          visit(item, depth + 1),
        ]),
      );
    return value;
  };
  return documents.map((document) => visit(document, 0));
}

/** The marker mirrors the SQLite backstop: keep strings that may carry encoded references. */
export function collectReferenceStrings(
  documents: readonly unknown[],
): string[] {
  const strings = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      // SQLite's backstop uses the same deliberately broad character test.
      // Encoded/HTML entities and backslash-escaped URL forms are included.
      if (/[/\\&%]/.test(value)) strings.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item);
    } else if (value !== null && typeof value === "object") {
      for (const item of Object.values(value)) visit(item);
    }
  };
  for (const document of documents) visit(document);
  return [...strings];
}

/** Keep unknown direct URLs as URL identities; no Media row is required for protection. */
export function collectMediaReferenceRows(
  documents: readonly unknown[],
  aliases: readonly ManagedMediaReference[],
  ownOrigins: readonly string[] = [],
): CollectedMediaReference[] {
  const normalized = normalizeReferenceDocuments(documents);
  const result = new Map<string, CollectedMediaReference>();
  for (const identity of collectManagedMediaReferences(
    normalized,
    aliases,
    ownOrigins,
  ).values()) {
    result.set(mediaIdentityKey(identity), { ...identity, urlKey: null });
  }
  for (const value of collectReferenceStrings(normalized)) {
    replaceMediaUrlReferences(value, (url) => {
      if (
        !/^(?:https?:)?\/\//i.test(url) &&
        !/^(?:\.{0,2}\/)?(?:images\/|media\/file\/)/.test(url)
      )
        return url;
      const urlKey = directMediaUrlKey(url);
      if (urlKey)
        result.set(JSON.stringify(["__url", urlKey]), {
          provider: "__url",
          key: urlKey,
          urlKey,
        });
      return url;
    });
  }
  // A Telegram DELETE removes a message, while reads use the fileId. Pin both.
  for (const alias of aliases) {
    const identity = normalizeMediaIdentity(alias.provider, alias.key);
    const message = telegramMessageId(alias.provider, alias.key);
    if (identity && message && result.has(mediaIdentityKey(identity)))
      result.set(
        mediaIdentityKey({ provider: "__telegram_message", key: message }),
        { provider: "__telegram_message", key: message, urlKey: null },
      );
  }
  for (const value of collectReferenceStrings(normalized)) {
    replaceMediaUrlReferences(value, (url) => {
      if (parseManagedMediaUrl(url, ownOrigins)?.provider === "telegram") {
        const path = new URL(url, "https://media.invalid").pathname;
        const raw = decodeURIComponent(
          path.slice(path.indexOf("/telegram/") + 10),
        );
        const message = telegramMessageId("telegram", raw);
        if (message)
          result.set(
            mediaIdentityKey({ provider: "__telegram_message", key: message }),
            { provider: "__telegram_message", key: message, urlKey: null },
          );
      }
      return url;
    });
  }
  return [...result.values()];
}

/** Canonical numeric message id; synthetic legacy handles are never remote targets. */
export function telegramMessageId(
  provider: string,
  key: string,
): string | null {
  if (provider !== "telegram") return null;
  const match = /^(?:telegram\/)?([0-9]+):[A-Za-z0-9_-]+$/.exec(key);
  return match ? match[1].replace(/^0+(?=\d)/, "") : null;
}

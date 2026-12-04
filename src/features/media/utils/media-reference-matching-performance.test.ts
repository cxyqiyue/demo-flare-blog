import { afterEach, describe, expect, it, vi } from "vitest";
import {
  contentReferencesMedia,
  directMediaUrlKey,
  type ManagedMediaReference,
  type MediaIdentity,
  mediaIdentityKey,
  parseManagedMediaUrl,
  replaceMediaUrlReferences,
} from "./post-media-access";

const origins = ["https://blog.example.com", "https://cdn.example.com"];
const target = { provider: "r2", key: "target.png" };
const NativeURL = globalThis.URL;

afterEach(() => vi.unstubAllGlobals());

function countUrlConstructions() {
  const inputs: string[] = [];
  vi.stubGlobal(
    "URL",
    class extends NativeURL {
      constructor(input: string | URL, base?: string | URL) {
        inputs.push(String(input));
        super(input, base);
      }
    },
  );
  return inputs;
}

// The deployed read predicate's candidate enumeration is the compatibility oracle.
// Rewriting still requires all candidates, unlike the existence-only predicate.
function deployedStringPredicate(
  value: string,
  identity: MediaIdentity,
  aliases: readonly ManagedMediaReference[],
) {
  const expected = mediaIdentityKey(identity);
  const direct = new Set(
    aliases
      .map((item) => directMediaUrlKey(item.url))
      .filter((key): key is string => key !== null),
  );
  let found = false;
  replaceMediaUrlReferences(value, (url) => {
    const parsed = parseManagedMediaUrl(url, origins);
    if (
      (parsed && mediaIdentityKey(parsed) === expected) ||
      direct.has(directMediaUrlKey(url) ?? "")
    )
      found = true;
    return url;
  });
  return found;
}

describe("bounded media URL matching work", () => {
  it("stops URL parsing inside one long string after the first association", () => {
    const inputs = countUrlConstructions();
    const tail = Array.from(
      { length: 400 },
      (_, index) => `<img src="/images/later-${index}.png">`,
    ).join(" ");
    expect(
      contentReferencesMedia(
        `<img src="/images/target.png"> ${tail}`,
        target,
        [],
        origins,
      ),
    ).toBe(true);
    expect(
      inputs.filter((input) => input.startsWith("/images/later-")),
    ).toEqual([]);
    expect(inputs.length).toBeLessThan(15);
  });

  it("prepares trusted origins once when every candidate must be checked", () => {
    const inputs = countUrlConstructions();
    const content = Array.from({ length: 120 }, (_, index) => ({
      src: `https://evil.example/images/target.png?item=${index}`,
    }));
    expect(contentReferencesMedia(content, target, [], origins)).toBe(false);
    for (const origin of origins) {
      expect(inputs.filter((input) => input === origin)).toHaveLength(1);
    }
  });

  it("does not turn invalid direct aliases into associations", () => {
    const aliases = [
      { provider: "imgbb", key: "invalid", url: "javascript:alert(1)" },
    ];
    const identity = { provider: "imgbb", key: "invalid" };
    for (const text of [
      "javascript:alert(1)",
      "data:image/png;base64,Zm9v",
      "mailto:user@example.com",
    ]) {
      expect(deployedStringPredicate(text, identity, aliases)).toBe(false);
      expect(contentReferencesMedia(text, identity, aliases, origins)).toBe(
        false,
      );
    }
  });

  it("preserves deployed candidate semantics and direct aliases without modifying content", () => {
    const aliases = [
      {
        provider: "imgbb",
        key: "registered",
        url: "https://remote.example/a.png?x=1&y=2",
      },
    ];
    const urls = [
      "/images/target.png",
      "images/target.png?size=20#preview",
      "https://blog.example.com/images/target.png",
      "//cdn.example.com/images/target.png",
      "https://evil.example/images/target.png",
      "/images/a%252Fb.png",
      "/images/%ZZ",
      "/media/file/r2-native/target.png",
      "/media/file/telegram/999%3Afile_one",
      "/media/file/discord/00123%3A00",
      "/media/file/discord/123%3A-1",
      "https://remote.example/a.png?x=1&amp;y=2",
      "&#47;images&#47;target.png",
      "/images/target.png)",
      "javascript:/images/target.png",
      "unrelated plain text",
    ];
    const targets = [
      target,
      { provider: "r2", key: "a%2Fb.png" },
      { provider: "telegram", key: "file_one" },
      { provider: "discord", key: "123" },
      { provider: "imgbb", key: "registered" },
    ];
    for (const url of urls) {
      for (const text of [
        url,
        `<img src="${url}">`,
        `<a href=${url}>x</a>`,
        `![x](${url})`,
        `before ${url} after`,
      ]) {
        for (const identity of targets) {
          const content = { body: [{ text }], ignored: null };
          const original = structuredClone(content);
          expect(
            contentReferencesMedia(content, identity, aliases, origins),
            text,
          ).toBe(deployedStringPredicate(text, identity, aliases));
          expect(content).toEqual(original);
        }
      }
    }
  });
});

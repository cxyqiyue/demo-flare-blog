import { describe, expect, it } from "vitest";
import { matchesIfRange, parseByteRange, resolveByteRange } from "./byte-range";

describe("single byte ranges", () => {
  it.each([
    ["bytes=0-0", { start: 0, end: 0, header: "bytes=0-0" }],
    ["bytes=5-", { start: 5, end: null, header: "bytes=5-" }],
    ["bytes=-3", { start: null, end: 3, header: "bytes=-3" }],
  ] as const)("parses %s", (value, expected) => {
    expect(parseByteRange(value)).toEqual(expected);
  });

  it.each([
    "bytes=", "bytes=abc", "bytes=2-1", "bytes=0-1,4-5", "items=0-1",
    "bytes=-", "bytes=-0", "bytes=9007199254740992-", "bytes=0-9007199254740992",
    `bytes=${"9".repeat(400)}-`,
  ])(
    "rejects unsupported range %s",
    (value) => expect(parseByteRange(value)).toBeNull(),
  );

  it.each([
    [{ start: 0, end: 0, header: "bytes=0-0" }, 10, { start: 0, end: 0, length: 1 }],
    [{ start: 5, end: null, header: "bytes=5-" }, 10, { start: 5, end: 9, length: 5 }],
    [{ start: null, end: 3, header: "bytes=-3" }, 10, { start: 7, end: 9, length: 3 }],
    [{ start: null, end: 0, header: "bytes=-0" }, 10, null],
    [{ start: 10, end: null, header: "bytes=10-" }, 10, null],
    [{ start: 0, end: 99, header: "bytes=0-99" }, 10, { start: 0, end: 9, length: 10 }],
    [{ start: 0, end: 0, header: "bytes=0-0" }, 0, null],
  ] as const)("resolves %j against %i bytes", (range, size, expected) => {
    expect(resolveByteRange(range, size)).toEqual(expected);
  });
});

describe("If-Range", () => {
  const date = new Date("2026-12-08T00:00:00.000Z");
  it("allows absent validators and an exact strong ETag", () => {
    expect(matchesIfRange(null, '"v1"', date)).toBe(true);
    expect(matchesIfRange('"v1"', '"v1"', date)).toBe(true);
  });
  it("does not match weak or changed ETags", () => {
    expect(matchesIfRange('W/"v1"', '"v1"', date)).toBe(false);
    expect(matchesIfRange('"v2"', '"v1"', date)).toBe(false);
  });
  it("supports the exact last-modified validator", () => {
    expect(matchesIfRange(date.toUTCString(), undefined, date)).toBe(true);
    expect(matchesIfRange(new Date(date.getTime() - 1000).toUTCString(), undefined, date)).toBe(false);
  });
});

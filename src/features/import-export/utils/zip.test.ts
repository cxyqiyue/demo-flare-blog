import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildZip,
  inspectZip,
  listDirectories,
  listFiles,
  parseZip,
  readJsonFile,
  readTextFile,
  ZIP_BUDGET,
} from "@/features/import-export/utils/zip";

describe("buildZip + parseZip round-trip", () => {
  it("should round-trip a single text file", () => {
    const zip = buildZip({ "hello.txt": "world" });
    const files = parseZip(zip);

    expect(readTextFile(files, "hello.txt")).toBe("world");
  });

  it("should round-trip multiple files", () => {
    const zip = buildZip({ "a.txt": "A", "b.txt": "B" });
    const files = parseZip(zip);

    expect(readTextFile(files, "a.txt")).toBe("A");
    expect(readTextFile(files, "b.txt")).toBe("B");
  });

  it("should round-trip binary data", () => {
    const binary = new Uint8Array([0, 1, 2, 128, 255]);
    const zip = buildZip({ "data.bin": binary });
    const files = parseZip(zip);

    expect(files["data.bin"]).toEqual(binary);
  });

  it("should handle nested directory paths", () => {
    const zip = buildZip({ "posts/my-post/index.md": "content" });
    const files = parseZip(zip);

    expect(readTextFile(files, "posts/my-post/index.md")).toBe("content");
  });

  it("should handle empty file content", () => {
    const zip = buildZip({ "empty.txt": "" });
    const files = parseZip(zip);

    expect(readTextFile(files, "empty.txt")).toBe("");
  });

  it("should handle Chinese content", () => {
    const zip = buildZip({ "中文.md": "你好世界" });
    const files = parseZip(zip);

    expect(readTextFile(files, "中文.md")).toBe("你好世界");
  });
});

describe("readTextFile", () => {
  const files: Record<string, Uint8Array> = {
    "test.txt": strToU8("hello"),
    "utf8.txt": strToU8("你好"),
  };

  it("should read text from known path", () => {
    expect(readTextFile(files, "test.txt")).toBe("hello");
  });

  it("should return null for missing path", () => {
    expect(readTextFile(files, "missing.txt")).toBeNull();
  });

  it("should handle UTF-8 content", () => {
    expect(readTextFile(files, "utf8.txt")).toBe("你好");
  });
});

describe("readJsonFile", () => {
  it("should parse valid JSON", () => {
    const files: Record<string, Uint8Array> = {
      "data.json": strToU8('{"key":"value"}'),
    };
    expect(readJsonFile(files, "data.json")).toEqual({ key: "value" });
  });

  it("should return null for invalid JSON", () => {
    const files: Record<string, Uint8Array> = {
      "bad.json": strToU8("not json{"),
    };
    expect(readJsonFile(files, "bad.json")).toBeNull();
  });

  it("should return null for missing path", () => {
    expect(readJsonFile({}, "missing.json")).toBeNull();
  });

  it("should parse array JSON", () => {
    const files: Record<string, Uint8Array> = {
      "arr.json": strToU8("[1,2,3]"),
    };
    expect(readJsonFile(files, "arr.json")).toEqual([1, 2, 3]);
  });
});

describe("listFiles", () => {
  const files: Record<string, Uint8Array> = {
    "posts/a/1.md": new Uint8Array(),
    "posts/a/2.md": new Uint8Array(),
    "other/3.md": new Uint8Array(),
  };

  it("should list files matching prefix", () => {
    const result = listFiles(files, "posts/a/");
    expect(result).toHaveLength(2);
    expect(result).toContain("posts/a/1.md");
    expect(result).toContain("posts/a/2.md");
  });

  it("should return empty array when no match", () => {
    expect(listFiles(files, "nonexistent/")).toEqual([]);
  });
});

describe("adversarial ZIP budgets", () => {
  function directoryEntries(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const end = bytes.length - 22;
    let cursor = view.getUint32(end + 16, true);
    const entries: Array<{ central: number; local: number }> = [];
    for (let i = 0; i < view.getUint16(end + 10, true); i++) {
      entries.push({
        central: cursor,
        local: view.getUint32(cursor + 42, true),
      });
      cursor +=
        46 +
        view.getUint16(cursor + 28, true) +
        view.getUint16(cursor + 30, true) +
        view.getUint16(cursor + 32, true);
    }
    return { view, entries, end };
  }
  it.each([
    "../escape",
    "/absolute",
    "C:/drive",
    "a\\\\b",
    "a/./b",
    "a/../b",
  ])("rejects unsafe path %s before expansion", (path) => {
    expect(() => parseZip(zipSync({ [path]: strToU8("x") }))).toThrow(
      "archive path",
    );
  });
  it("rejects compressed byte and entry count limits before directory scanning", () => {
    expect(() =>
      parseZip(new Uint8Array(ZIP_BUDGET.compressedBytes + 1)),
    ).toThrow("compressed-size");
    const bytes = buildZip({ "a.txt": "a" });
    const { view, end } = directoryEntries(bytes);
    view.setUint16(end + 8, ZIP_BUDGET.entries + 1, true);
    view.setUint16(end + 10, ZIP_BUDGET.entries + 1, true);
    expect(() => inspectZip(bytes)).toThrow("entry budget");
  });
  it("rejects both advertised per-entry and aggregate expansion budgets", () => {
    const single = buildZip({ "a.txt": "a" });
    const first = directoryEntries(single);
    first.view.setUint32(
      first.entries[0].central + 24,
      ZIP_BUDGET.entryBytes + 1,
      true,
    );
    expect(() => inspectZip(single)).toThrow("expansion budget");
    const multiple = buildZip({ a: "a", b: "b", c: "c", d: "d" });
    const { entries, view } = directoryEntries(multiple);
    for (const entry of entries) {
      view.setUint32(entry.central + 24, 9 * 1024 * 1024, true);
      view.setUint32(entry.local + 22, 9 * 1024 * 1024, true);
    }
    expect(() => inspectZip(multiple)).toThrow("expansion budget");
  });
  it("rejects duplicate names in local and central headers instead of last-write wins", () => {
    const bytes = buildZip({ "a.txt": "a", "b.txt": "b" });
    const { entries } = directoryEntries(bytes);
    bytes[entries[1].central + 46] = 97;
    bytes[entries[1].local + 30] = 97;
    expect(() => parseZip(bytes)).toThrow("Duplicate archive path");
  });
  it("bounds a deflate stream whose real expansion exceeds the claimed size", () => {
    const bytes = zipSync({ "bomb.txt": new Uint8Array(250000) });
    const { entries, view } = directoryEntries(bytes);
    view.setUint32(entries[0].central + 24, 1, true);
    view.setUint32(entries[0].local + 22, 1, true);
    expect(() => parseZip(bytes)).toThrow("expanded-size mismatch");
  });
  it("checks CRC and rejects prototype paths before the ZIP library can mutate its accumulator", () => {
    const bytes = buildZip({ "a.txt": "a" });
    const { entries, view } = directoryEntries(bytes);
    view.setUint32(entries[0].central + 16, 0, true);
    expect(() => parseZip(bytes)).toThrow("integrity mismatch");
    const input: Record<string, string> = Object.create(null);
    input.__proto__ = "safe";
    expect(() => buildZip(input)).toThrow("Invalid archive path");
    const crafted = buildZip({ a12345678: "safe" });
    const entry = directoryEntries(crafted).entries[0];
    crafted.set(strToU8("__proto__"), entry.central + 46);
    crafted.set(strToU8("__proto__"), entry.local + 30);
    expect(() => parseZip(crafted)).toThrow("Invalid archive path");
    const files = parseZip(buildZip({ constructor: "safe" }));
    expect(Object.getPrototypeOf(files)).toBeNull();
    expect(readTextFile(files, "constructor")).toBe("safe");
  });
});

describe("listDirectories", () => {
  const files: Record<string, Uint8Array> = {
    "posts/alpha/index.md": new Uint8Array(),
    "posts/alpha/content.json": new Uint8Array(),
    "posts/beta/index.md": new Uint8Array(),
  };

  it("should list deduplicated top-level directories", () => {
    const result = listDirectories(files, "posts/");
    expect(result.sort()).toEqual(["alpha", "beta"]);
  });

  it("should return empty for no matching prefix", () => {
    expect(listDirectories(files, "nope/")).toEqual([]);
  });
});

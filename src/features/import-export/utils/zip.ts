import { Inflate, strFromU8, strToU8, zipSync } from "fflate";
import type { z } from "zod";

/** Leave room for JSON trees and the ZIP alongside decompressed bytes in a Worker. */
export const ZIP_BUDGET = {
  compressedBytes: 20 * 1024 * 1024,
  totalBytes: 32 * 1024 * 1024,
  entryBytes: 10 * 1024 * 1024,
  entries: 4000,
} as const;

export class ArchiveValidationError extends Error {}

export function assertArchivePath(path: string) {
  if (
    !path ||
    path.length > 1024 ||
    path.includes("\\") ||
    [...path].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) ||
    path.startsWith("/") ||
    /^[a-z]:/i.test(path) ||
    path
      .split("/")
      .some((part) => part === "." || part === ".." || part === "__proto__")
  ) {
    throw new ArchiveValidationError("Invalid archive path");
  }
}

export function assertCompressedSize(size: number) {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > ZIP_BUDGET.compressedBytes
  ) {
    throw new ArchiveValidationError("Archive compressed-size budget exceeded");
  }
}

export function buildZip(
  files: Record<string, Uint8Array | string>,
): Uint8Array {
  if (Object.keys(files).length > ZIP_BUDGET.entries)
    throw new ArchiveValidationError("Archive entry budget exceeded");
  const prepared: Record<string, Uint8Array> = Object.create(null);
  let total = 0;
  for (const [path, content] of Object.entries(files)) {
    assertArchivePath(path);
    // UTF-8 is at most three bytes per UTF-16 code unit. Encode only bounded strings.
    if (typeof content === "string" && content.length > ZIP_BUDGET.entryBytes)
      throw new ArchiveValidationError("Archive entry budget exceeded");
    const bytes = typeof content === "string" ? strToU8(content) : content;
    total += bytes.byteLength;
    if (
      bytes.byteLength > ZIP_BUDGET.entryBytes ||
      total > ZIP_BUDGET.totalBytes
    )
      throw new ArchiveValidationError("Archive expansion budget exceeded");
    prepared[path] = bytes;
  }
  const result = zipSync(prepared, { level: 6 });
  assertCompressedSize(result.byteLength);
  return result;
}

/** Validate every central/local header before allocating any expanded entry. */
export function inspectZip(data: Uint8Array) {
  assertCompressedSize(data.byteLength);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = data.length - 22;
  for (; end >= Math.max(0, data.length - 65557); end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === data.length)
      break;
  }
  if (end < 0 || end < data.length - 65557)
    throw new ArchiveValidationError("Invalid ZIP directory");
  const count = u16(end + 10);
  const directorySize = u32(end + 12);
  const directory = u32(end + 16);
  if (
    u16(end + 4) ||
    u16(end + 6) ||
    u16(end + 8) !== count ||
    count > ZIP_BUDGET.entries ||
    directory + directorySize !== end
  )
    throw new ArchiveValidationError(
      "Unsupported ZIP directory or entry budget exceeded",
    );
  const entries: Array<{
    path: string;
    size: number;
    compressed: number;
    start: number;
    method: number;
    crc: number;
  }> = [];
  const names = new Set<string>();
  const ranges: Array<[number, number]> = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let cursor = directory;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50)
      throw new ArchiveValidationError("Invalid ZIP entry");
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const compressed = u32(cursor + 20);
    const size = u32(cursor + 24);
    const nameSize = u16(cursor + 28);
    const extraSize = u16(cursor + 30);
    const commentSize = u16(cursor + 32);
    const local = u32(cursor + 42);
    if (
      cursor + 46 + nameSize + extraSize + commentSize > end ||
      flags & 1 ||
      (method !== 0 && method !== 8) ||
      size === 0xffffffff ||
      compressed === 0xffffffff ||
      u16(cursor + 34)
    )
      throw new ArchiveValidationError("Unsupported ZIP entry");
    const path = decoder.decode(
      data.subarray(cursor + 46, cursor + 46 + nameSize),
    );
    assertArchivePath(path);
    if (names.has(path))
      throw new ArchiveValidationError("Duplicate archive path");
    names.add(path);
    total += size;
    if (size > ZIP_BUDGET.entryBytes || total > ZIP_BUDGET.totalBytes)
      throw new ArchiveValidationError("Archive expansion budget exceeded");
    if (
      local + 30 > directory ||
      u32(local) !== 0x04034b50 ||
      u16(local + 8) !== method ||
      u16(local + 6) !== flags
    )
      throw new ArchiveValidationError("Invalid ZIP local header");
    const localNameSize = u16(local + 26);
    const start = local + 30 + localNameSize + u16(local + 28);
    if (
      start + compressed > directory ||
      decoder.decode(data.subarray(local + 30, local + 30 + localNameSize)) !==
        path
    )
      throw new ArchiveValidationError("ZIP size or name mismatch");
    if (
      !(flags & 8) &&
      (u32(local + 18) !== compressed || u32(local + 22) !== size)
    )
      throw new ArchiveValidationError("ZIP size mismatch");
    ranges.push([local, start + compressed]);
    entries.push({
      path,
      size,
      compressed,
      start,
      method,
      crc: u32(cursor + 16),
    });
    cursor += 46 + nameSize + extraSize + commentSize;
  }
  if (cursor !== end)
    throw new ArchiveValidationError("Invalid ZIP directory size");
  ranges.sort((a, b) => a[0] - b[0]);
  if (
    ranges.some((range, index) => index > 0 && range[0] < ranges[index - 1][1])
  )
    throw new ArchiveValidationError("Overlapping ZIP entries");
  return entries;
}

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

export function parseZip(data: Uint8Array): Record<string, Uint8Array> {
  const entries = inspectZip(data);
  const files: Record<string, Uint8Array> = Object.create(null);
  for (const entry of entries) {
    const output = new Uint8Array(entry.size);
    let written = 0;
    const accept = (chunk: Uint8Array) => {
      if (written + chunk.length > entry.size)
        throw new ArchiveValidationError("ZIP expanded-size mismatch");
      output.set(chunk, written);
      written += chunk.length;
    };
    if (entry.method === 0)
      accept(data.subarray(entry.start, entry.start + entry.compressed));
    else {
      const inflate = new Inflate((chunk) => accept(chunk));
      // Small input chunks bound even dishonest deflate output before accepting it.
      if (entry.compressed === 0) inflate.push(new Uint8Array(), true);
      for (let at = 0; at < entry.compressed; at += 64)
        inflate.push(
          data.subarray(
            entry.start + at,
            entry.start + Math.min(at + 64, entry.compressed),
          ),
          at + 64 >= entry.compressed,
        );
    }
    if (written !== entry.size || crc32(output) !== entry.crc)
      throw new ArchiveValidationError("ZIP content integrity mismatch");
    if (!entry.path.endsWith("/")) files[entry.path] = output;
  }
  return files;
}

export function readTextFile(
  files: Record<string, Uint8Array>,
  path: string,
): string | null {
  return Object.hasOwn(files, path) ? strFromU8(files[path]) : null;
}

export function readValidatedJsonFile<TSchema extends z.ZodSchema>(
  files: Record<string, Uint8Array>,
  path: string,
  schema: TSchema,
): z.infer<TSchema> | null {
  const text = readTextFile(files, path);
  if (!text) return null;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export function readJsonFile<T = unknown>(
  files: Record<string, Uint8Array>,
  path: string,
): T | null {
  const text = readTextFile(files, path);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
export function listFiles(
  files: Record<string, Uint8Array>,
  prefix: string,
): string[] {
  return Object.keys(files).filter((path) => path.startsWith(prefix));
}
export function listDirectories(
  files: Record<string, Uint8Array>,
  prefix: string,
): string[] {
  return [
    ...new Set(
      listFiles(files, prefix)
        .map((path) => path.slice(prefix.length).split("/")[0])
        .filter(Boolean),
    ),
  ];
}

export function parseByteRange(value: string) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : null;
  const end = last ? Number(last) : null;
  if (
    (start !== null && !Number.isSafeInteger(start)) ||
    (end !== null && !Number.isSafeInteger(end)) ||
    (start === null ? !end : end !== null && end < start)
  )
    return null;
  return { start, end, header: `bytes=${first}-${last}` };
}

export function resolveByteRange(
  range: ReturnType<typeof parseByteRange>,
  size: number,
) {
  if (!range || !Number.isSafeInteger(size) || size <= 0) return null;
  if (
    (range.start !== null &&
      (!Number.isSafeInteger(range.start) || range.start < 0)) ||
    (range.end !== null &&
      (!Number.isSafeInteger(range.end) || range.end < 0)) ||
    (range.start === null
      ? !range.end
      : range.end !== null && range.end < range.start)
  )
    return null;
  const start = range.start ?? Math.max(0, size - (range.end ?? 0));
  const end =
    range.start === null ? size - 1 : Math.min(range.end ?? size - 1, size - 1);
  return start < size ? { start, end, length: end - start + 1 } : null;
}

export function matchesIfRange(
  validator: string | null,
  etag?: string,
  lastModified?: Date,
) {
  if (validator === null) return true;
  const value = validator.trim();
  if (value.startsWith('"')) return value === etag;
  return lastModified !== undefined && value === lastModified.toUTCString();
}

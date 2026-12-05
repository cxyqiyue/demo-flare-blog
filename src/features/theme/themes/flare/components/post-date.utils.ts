export type PostDateValue = Date | string | number | null | undefined;

/** Public Post dates follow the archive's UTC day, independent of viewer timezone. */
export function getPostDate(value: PostDateValue, locale: string) {
  const date = value == null ? undefined : new Date(value);
  if (!date || !Number.isFinite(date.getTime())) {
    return { dateTime: undefined, label: "—" };
  }
  return {
    dateTime: date.toISOString(),
    label: new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date),
  };
}

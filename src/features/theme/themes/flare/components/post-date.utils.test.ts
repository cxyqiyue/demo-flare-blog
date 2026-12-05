import { describe, expect, it } from "vitest";
import { getPostDate } from "./post-date.utils";

describe("getPostDate", () => {
  it("formats the archive calendar day in UTC regardless of display locale", () => {
    const date = new Date("2026-10-19T00:30:00.000Z");
    expect(getPostDate(date, "en-US")).toEqual({
      dateTime: "2026-10-19T00:30:00.000Z",
      label: "October 19, 2026",
    });
    expect(getPostDate(date, "zh-CN").label).toBe("2026年10月19日");
  });

  it.each([
    null,
    undefined,
    "not-a-date",
  ])("provides a safe label for invalid/missing dates (%s)", (date) => {
    expect(getPostDate(date, "en-US")).toEqual({
      dateTime: undefined,
      label: "—",
    });
  });
});

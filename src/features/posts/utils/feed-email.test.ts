import { describe, expect, it } from "vitest";
import type { SiteConfig } from "@/features/config/config.schema";
import { getPublicFeedEmail } from "./feed";

const social = (url: string) =>
  [{ platform: "email", url }] as unknown as SiteConfig["social"];

describe("getPublicFeedEmail", () => {
  it("decodes an encoded mailto address", () => {
    expect(
      getPublicFeedEmail(social("mailto:hello%40example.com?subject=Hi")),
    ).toBe("hello@example.com");
  });

  it("omits malformed percent-encoded addresses instead of throwing", () => {
    expect(
      getPublicFeedEmail(social("mailto:hello%ZZ@example.com")),
    ).toBeUndefined();
  });
});

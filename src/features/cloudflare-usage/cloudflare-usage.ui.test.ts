import { afterEach, describe, expect, it } from "vitest";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";
import { CF_SERVICES } from "./cloudflare-usage.schema";
import {
  formatCloudflareUpdatedAt,
  getCloudflareServiceDescription,
  getCloudflareServiceLabel,
} from "./cloudflare-usage.ui";

const originalGetLocale = getLocale;
afterEach(() => overwriteGetLocale(originalGetLocale));

describe("Cloudflare usage localization", () => {
  it("resolves every service label and description in both locales at call time", () => {
    for (const service of CF_SERVICES) {
      overwriteGetLocale(() => "en");
      const english = getCloudflareServiceDescription(service);
      expect(english.length).toBeGreaterThan(0);
      expect(english).not.toMatch(/[一-鿿]/u);
      expect(getCloudflareServiceLabel(service).length).toBeGreaterThan(0);
      overwriteGetLocale(() => "zh");
      expect(getCloudflareServiceDescription(service)).not.toBe(english);
      expect(getCloudflareServiceLabel(service).length).toBeGreaterThan(0);
    }
    overwriteGetLocale(() => "en");
    expect(getCloudflareServiceLabel("kvWrites")).toBe("KV Writes");
    overwriteGetLocale(() => "zh");
    expect(getCloudflareServiceLabel("kvWrites")).toBe("KV 写入次数");
  });

  it("keeps unknown service names and omits unknown descriptions", () => {
    expect(getCloudflareServiceLabel("future", "Future Service")).toBe(
      "Future Service",
    );
    expect(getCloudflareServiceLabel("future")).toBe("future");
    expect(getCloudflareServiceDescription("future")).toBe("");
    expect(getCloudflareServiceDescription("toString")).toBe("");
  });

  it.each([
    "en",
    "zh",
  ] as const)("formats timestamps using the active %s locale", (locale) => {
    overwriteGetLocale(() => locale);
    const timestamp = Date.UTC(2026, 0, 15, 13, 45);
    expect(formatCloudflareUpdatedAt(timestamp)).toBe(
      new Date(timestamp).toLocaleString(locale),
    );
    const unknown = locale === "zh" ? "未知" : "Unknown";
    expect(formatCloudflareUpdatedAt()).toBe(unknown);
    expect(formatCloudflareUpdatedAt("invalid")).toBe(unknown);
  });
});

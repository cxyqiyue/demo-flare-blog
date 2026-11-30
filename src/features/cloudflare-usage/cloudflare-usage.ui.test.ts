import { afterEach, describe, expect, it } from "vitest";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";
import { CLOUDFLARE_WEBHOOK_NOT_CONFIGURED } from "./cloudflare-usage.errors";
import { CF_SERVICES } from "./cloudflare-usage.schema";
import {
  formatCloudflareUpdatedAt,
  getCloudflareServiceDescription,
  getCloudflareServiceLabel,
  getCloudflareWebhookTestError,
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
    ["en", "Configure a Webhook endpoint in Notifications first."],
    ["zh", "需先在「通知」中配置 Webhook 端点"],
  ] as const)("localizes the missing Webhook endpoint error in %s", (locale, message) => {
    overwriteGetLocale(() => locale);
    expect(
      getCloudflareWebhookTestError(CLOUDFLARE_WEBHOOK_NOT_CONFIGURED),
    ).toBe(message);
  });

  it("preserves other Webhook delivery diagnostics", () => {
    const diagnostic = "HTTP 502: Bad Gateway";
    expect(getCloudflareWebhookTestError(diagnostic)).toBe(diagnostic);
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

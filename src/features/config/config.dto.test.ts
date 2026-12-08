import { describe, expect, it } from "vitest";
import { toAdminSystemConfigSummary } from "./config.dto";
import { DEFAULT_CONFIG } from "./config.schema";

describe("administrator config summary DTO", () => {
  it("keeps useful status while excluding all credential and free-form values", () => {
    const secret = "dto-secret-must-never-cross-boundary";
    const dto = toAdminSystemConfigSummary({
      ...DEFAULT_CONFIG,
      email: {
        ...DEFAULT_CONFIG.email,
        apiKey: secret,
        password: secret,
        host: "smtp.example.test",
      },
      notification: {
        ...DEFAULT_CONFIG.notification,
        admin: { channels: { email: true, webhook: true } },
        webhooks: [
          {
            id: secret,
            name: secret,
            url: secret,
            secret,
            enabled: true,
            events: [],
          },
        ],
      },
      ai: {
        ...DEFAULT_CONFIG.ai,
        activeProviderId: secret,
        providers: [
          {
            id: secret,
            name: secret,
            type: "openai-compatible",
            baseUrl: secret,
            apiKey: secret,
            model: secret,
          },
        ],
      },
      imageHosting: {
        ...DEFAULT_CONFIG.imageHosting,
        activeProvider: "s3",
        s3: {
          ...DEFAULT_CONFIG.imageHosting?.s3,
          endpoint: secret,
          accessKeyId: secret,
          secretAccessKey: secret,
        },
        apiProviders: [
          {
            id: secret,
            name: secret,
            type: "imgbb",
            apiKey: secret,
            apiEndpoint: secret,
          },
        ],
        telegram: { botToken: secret, chatId: secret, proxyUrl: secret },
        discord: { botToken: secret, channelId: secret, proxyUrl: secret },
        huggingface: { token: secret, repo: secret },
        webdav: {
          baseUrl: secret,
          username: secret,
          password: secret,
          publicUrl: secret,
        },
        moderation: {
          channel: "moderatecontent",
          moderateContentApiKey: secret,
          nsfwApiUrl: secret,
        },
        imgbb: { apiKey: secret },
        ffsky: { apiKey: secret },
      },
      challenge: {
        provider: "turnstile",
        scope: "full-site",
        turnstile: { enabled: true, siteKey: secret, secretKey: secret },
      },
      wechatVerify: { fileName: secret, fileContent: secret },
      cloudflareAnalytics: { enabled: true, apiToken: secret },
      site: { ...DEFAULT_CONFIG.site, title: secret, description: secret },
      friendLinks: {
        siteInfo: { name: secret, url: secret, email: secret },
        applyRules: [{ id: secret, content: secret }],
      },
    });

    expect(JSON.stringify(dto)).not.toContain(secret);
    expect(dto).toEqual({
      site: { configured: true },
      email: { configured: true },
      notifications: {
        emailEnabled: true,
        webhookEnabled: true,
        webhookCount: 1,
      },
      subscription: { allUserNotifyEnabled: false },
      ai: { workersAiEnabled: true, providerCount: 1 },
      imageHosting: {
        activeProvider: "s3",
        enabledChannelCount: 5,
        protectedLinks: true,
      },
      challenge: { provider: "turnstile", scope: "full-site", enabled: true },
      usage: { enabled: false },
      cloudflareAnalytics: { enabled: true },
      storage: { kvEnabled: true },
      friendLinks: { configured: true, applyRuleCount: 1 },
    });
  });

  it("preserves explicitly configured direct links", () => {
    const dto = toAdminSystemConfigSummary({
      imageHosting: { linkAccess: { mode: "direct" } },
    });
    expect(dto.imageHosting.protectedLinks).toBe(false);
  });

  it("returns only conservative defaults for empty config", () => {
    expect(toAdminSystemConfigSummary({})).toEqual({
      site: { configured: false },
      email: { configured: false },
      notifications: {
        emailEnabled: false,
        webhookEnabled: false,
        webhookCount: 0,
      },
      subscription: { allUserNotifyEnabled: false },
      ai: { workersAiEnabled: false, providerCount: 0 },
      imageHosting: {
        activeProvider: null,
        enabledChannelCount: 0,
        protectedLinks: true,
      },
      challenge: { provider: "none", scope: "auth-only", enabled: false },
      usage: { enabled: false },
      cloudflareAnalytics: { enabled: false },
      storage: { kvEnabled: true },
      friendLinks: { configured: false, applyRuleCount: 0 },
    });
  });
});

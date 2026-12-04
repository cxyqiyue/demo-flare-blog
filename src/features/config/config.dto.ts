import type {
  ConfigSectionRevisions,
  SystemConfig,
} from "@/features/config/config.schema";
import { redactConfigSecrets } from "./config-secrets";
import type { ConfiguredSecret } from "./config-secrets.schema";

export interface SystemSettingsDto {
  config: SystemConfig;
  sectionRevisions: ConfigSectionRevisions;
  configuredSecrets: ConfiguredSecret[];
}
export function toSystemSettingsDto(
  config: SystemConfig,
  sectionRevisions: ConfigSectionRevisions,
): SystemSettingsDto {
  return {
    ...redactConfigSecrets(config),
    sectionRevisions: { ...sectionRevisions },
  };
}

/**
 * A credential-free configuration overview for ordinary administrators.
 * It intentionally contains only enums, booleans and counts: no free-form
 * settings, user-controlled identifiers, URLs, filenames, tokens or credential text.
 */
export interface AdminSystemConfigSummary {
  site: { configured: boolean };
  email: { configured: boolean };
  notifications: {
    emailEnabled: boolean;
    webhookEnabled: boolean;
    webhookCount: number;
  };
  subscription: { allUserNotifyEnabled: boolean };
  ai: { workersAiEnabled: boolean; providerCount: number };
  imageHosting: {
    activeProvider: NonNullable<SystemConfig["imageHosting"]>["activeProvider"];
    enabledChannelCount: number;
    protectedLinks: boolean;
  };
  challenge: {
    provider: NonNullable<SystemConfig["challenge"]>["provider"];
    scope: NonNullable<SystemConfig["challenge"]>["scope"];
    enabled: boolean;
  };
  usage: { enabled: boolean };
  cloudflareAnalytics: { enabled: boolean };
  storage: { kvEnabled: boolean };
  friendLinks: { configured: boolean; applyRuleCount: number };
}

export function toAdminSystemConfigSummary(
  config: SystemConfig,
): AdminSystemConfigSummary {
  const imageHosting = config.imageHosting;
  const provider = config.challenge?.provider ?? "none";
  const turnstile = config.challenge?.turnstile;
  const altcha = config.challenge?.altcha ?? config.challenge?.pow;
  const aiProviders = config.ai?.providers ?? [];
  const site = config.site;
  const friendLinks = config.friendLinks;

  return {
    site: {
      configured: Boolean(site?.title?.trim() || site?.description?.trim()),
    },
    email: {
      configured: Boolean(
        config.email?.apiKey?.trim() ||
          config.email?.password?.trim() ||
          config.email?.host?.trim(),
      ),
    },
    notifications: {
      emailEnabled: config.notification?.admin?.channels?.email ?? false,
      webhookEnabled: config.notification?.admin?.channels?.webhook ?? false,
      webhookCount: config.notification?.webhooks?.length ?? 0,
    },
    subscription: {
      allUserNotifyEnabled: config.subscription?.allUserNotifyEnabled ?? false,
    },
    ai: {
      workersAiEnabled: config.ai?.workersAi?.enabled ?? false,
      providerCount: aiProviders.length,
    },
    imageHosting: {
      activeProvider: imageHosting?.activeProvider ?? null,
      enabledChannelCount: [
        imageHosting?.r2Native?.articleEnabled ||
          imageHosting?.r2Native?.commentEnabled,
        imageHosting?.s3?.articleEnabled || imageHosting?.s3?.commentEnabled,
        imageHosting?.apiProviders?.some(
          (item) => item.articleEnabled || item.commentEnabled,
        ),
        Boolean(
          imageHosting?.telegram?.botToken?.trim() &&
            imageHosting.telegram.chatId?.trim(),
        ),
        Boolean(
          imageHosting?.discord?.botToken?.trim() &&
            imageHosting.discord.channelId?.trim(),
        ),
        Boolean(
          imageHosting?.huggingface?.token?.trim() &&
            imageHosting.huggingface.repo?.trim(),
        ),
        Boolean(imageHosting?.webdav?.baseUrl?.trim()),
      ].filter(Boolean).length,
      protectedLinks: imageHosting?.linkAccess?.mode === "protected",
    },
    challenge: {
      provider,
      scope: config.challenge?.scope ?? "auth-only",
      enabled:
        provider === "turnstile"
          ? (turnstile?.enabled ?? false)
          : provider === "altcha"
            ? (altcha?.enabled ?? false)
            : false,
    },
    usage: { enabled: config.usage?.enabled ?? false },
    cloudflareAnalytics: {
      enabled: config.cloudflareAnalytics?.enabled ?? false,
    },
    storage: { kvEnabled: config.storage?.kvEnabled ?? true },
    friendLinks: {
      configured: Boolean(
        friendLinks?.siteInfo?.name?.trim() ||
          friendLinks?.siteInfo?.url?.trim(),
      ),
      applyRuleCount: friendLinks?.applyRules?.length ?? 0,
    },
  };
}

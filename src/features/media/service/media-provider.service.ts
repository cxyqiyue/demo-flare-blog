import type { SystemConfig } from "@/features/config/config.schema";
import {
  DEFAULT_FFSKY_API_ENDPOINT,
  IMGBB_API_ENDPOINT,
} from "@/features/image-hosting/image-hosting.schema";
import { resolveValidatedS3Config } from "@/features/image-hosting/s3/s3-upload";

/** Request-local only. Never serialize configuration or credentials into a receipt. */
export interface MediaUploadProvenance {
  provider: string;
  providerIdentity: string | null;
  config: SystemConfig | undefined;
}

export function canonicalMediaProvider(provider: string): string {
  return provider === "r2-native" ? "r2" : provider;
}

/** Only this digest may be persisted. Endpoint/account changes fence old objects. */
export async function mediaProviderIdentity(
  env: Env,
  provider: string,
  config?: SystemConfig,
): Promise<string | null> {
  const ih = config?.imageHosting;
  let scope: unknown[];
  switch (canonicalMediaProvider(provider)) {
    case "r2":
      scope = [
        "r2",
        env.DOMAIN ?? null,
        (env as Env & { CDN_DOMAIN?: string }).CDN_DOMAIN ?? null,
      ];
      break;
    case "s3": {
      const cfg = resolveValidatedS3Config(ih?.s3);
      if (!cfg) return null;
      scope = [
        "s3",
        cfg.endpoint,
        cfg.bucket,
        cfg.region,
        cfg.pathStyle,
        cfg.accessKeyId,
      ];
      break;
    }
    case "huggingface":
      if (!ih?.huggingface?.repo?.trim() || !ih.huggingface.token?.trim())
        return null;
      scope = [
        "huggingface",
        ih.huggingface.repo.trim(),
        ih.huggingface.token.trim(),
      ];
      break;
    case "webdav":
      if (!ih?.webdav?.baseUrl?.trim()) return null;
      scope = [
        "webdav",
        ih.webdav.baseUrl.trim().replace(/\/+$/, ""),
        ih.webdav.username ?? "",
        ih.webdav.password ?? "",
      ];
      break;
    case "telegram":
      if (!ih?.telegram?.botToken?.trim() || !ih.telegram.chatId?.trim())
        return null;
      scope = [
        "telegram",
        ih.telegram.chatId.trim(),
        ih.telegram.botToken.trim(),
        ih.telegram.proxyUrl ?? "",
      ];
      break;
    case "discord":
      if (!ih?.discord?.botToken?.trim() || !ih.discord.channelId?.trim())
        return null;
      scope = [
        "discord",
        ih.discord.channelId.trim(),
        ih.discord.botToken.trim(),
        ih.discord.proxyUrl ?? "",
      ];
      break;
    default: {
      // Exact stable instance ID, never whichever instance is currently first.
      const instance = ih?.apiProviders?.find((item) => item.id === provider);
      if (!instance?.apiKey?.trim()) return null;
      scope = [
        "api-key",
        instance.id,
        instance.type,
        instance.type === "imgbb"
          ? IMGBB_API_ENDPOINT
          : instance.apiEndpoint?.trim() || DEFAULT_FFSKY_API_ENDPOINT,
        instance.apiKey.trim(),
      ];
    }
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(scope)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function captureMediaUploadProvenance(
  env: Env,
  provider: string,
  config?: SystemConfig,
): Promise<MediaUploadProvenance> {
  const snapshot = config === undefined ? undefined : structuredClone(config);
  return {
    provider,
    config: snapshot,
    providerIdentity: await mediaProviderIdentity(env, provider, snapshot),
  };
}

/** Native R2 has a fixed binding; legacy external rows have no proven connection. */
export function registeredMediaIdentityError(
  provider: string,
  registeredIdentity: string | null,
  currentIdentity: string | null,
): "MEDIA_REMOTE_IDENTITY_UNPROVEN" | "MEDIA_PROVIDER_CHANGED" | null {
  if (canonicalMediaProvider(provider) !== "r2" && !registeredIdentity)
    return "MEDIA_REMOTE_IDENTITY_UNPROVEN";
  if (
    !currentIdentity ||
    (registeredIdentity && registeredIdentity !== currentIdentity)
  )
    return "MEDIA_PROVIDER_CHANGED";
  return null;
}

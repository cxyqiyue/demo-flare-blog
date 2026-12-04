import type { ConfigSection, SystemConfig } from "./config.schema";
import {
  type ConfigSecretAction,
  ConfigSecretActionSchema,
  type ConfigSecretReference,
  type ConfiguredSecret,
  SECRET_CLEAR_SENTINEL,
} from "./config-secrets.schema";

type SecretSlot = ConfigSecretReference & {
  formPath: string;
  identity: string;
  value: string;
  set: (value: string) => void;
};
const identity = (...values: unknown[]) =>
  JSON.stringify(values.map((value) => value ?? ""));
export const secretReferenceKey = (ref: ConfigSecretReference) =>
  `${ref.path}:${ref.providerId ?? ""}:${ref.providerType ?? ""}`;

/** Enumerate real fields, never traverse a client-supplied object path. */
export function configSecretSlots(config: SystemConfig): SecretSlot[] {
  const slots: SecretSlot[] = [];
  function slot<T extends object>(
    owner: T | undefined,
    key: keyof T,
    path: ConfigSecretReference["path"],
    ownerIdentity: string,
    formPath: string = path,
    ref: Omit<ConfigSecretReference, "path"> = {},
  ) {
    if (!owner) return;
    slots.push({
      path,
      ...ref,
      formPath,
      identity: ownerIdentity,
      value: typeof owner[key] === "string" ? (owner[key] as string) : "",
      set: (value) => {
        owner[key] = value as T[keyof T];
      },
    });
  }
  const email = config.email;
  const emailIdentity = identity(
    email?.host?.trim().toLowerCase(),
    email?.port ?? 465,
    email?.username?.trim(),
  );
  if (email && Object.hasOwn(email, "apiKey")) {
    slot(email, "apiKey", "email.apiKey", emailIdentity);
  }
  slot(email, "password", "email.password", emailIdentity);
  config.ai?.providers?.forEach((provider, index) =>
    slot(
      provider,
      "apiKey",
      "ai.providers.apiKey",
      identity(provider.id, provider.type, provider.baseUrl?.trim()),
      `ai.providers.${index}.apiKey`,
      { providerId: provider.id, providerType: provider.type },
    ),
  );
  const ih = config.imageHosting;
  const s3Identity = identity(
    ih?.s3?.provider,
    ih?.s3?.endpoint?.trim(),
    ih?.s3?.bucket,
    ih?.s3?.region,
  );
  slot(ih?.s3, "accessKeyId", "imageHosting.s3.accessKeyId", s3Identity);
  slot(
    ih?.s3,
    "secretAccessKey",
    "imageHosting.s3.secretAccessKey",
    s3Identity,
  );
  ih?.apiProviders?.forEach((provider, index) =>
    slot(
      provider,
      "apiKey",
      "imageHosting.apiProviders.apiKey",
      identity(provider.id, provider.type, provider.apiEndpoint?.trim()),
      `imageHosting.apiProviders.${index}.apiKey`,
      { providerId: provider.id, providerType: provider.type },
    ),
  );
  slot(
    ih?.telegram,
    "botToken",
    "imageHosting.telegram.botToken",
    identity("telegram", ih?.telegram?.proxyUrl?.trim()),
  );
  slot(
    ih?.discord,
    "botToken",
    "imageHosting.discord.botToken",
    identity("discord", ih?.discord?.proxyUrl?.trim()),
  );
  slot(
    ih?.huggingface,
    "token",
    "imageHosting.huggingface.token",
    identity("huggingface", ih?.huggingface?.repo),
  );
  slot(
    ih?.webdav,
    "password",
    "imageHosting.webdav.password",
    identity(ih?.webdav?.baseUrl?.trim(), ih?.webdav?.username),
  );
  slot(
    ih?.moderation,
    "moderateContentApiKey",
    "imageHosting.moderation.moderateContentApiKey",
    identity("moderatecontent"),
  );
  slot(
    config.challenge?.turnstile,
    "secretKey",
    "challenge.turnstile.secretKey",
    identity(config.challenge?.turnstile?.siteKey),
  );
  slot(
    config.wechatVerify,
    "fileContent",
    "wechatVerify.fileContent",
    identity(config.wechatVerify?.fileName),
  );
  slot(
    config.cloudflareAnalytics,
    "apiToken",
    "cloudflareAnalytics.apiToken",
    identity("cloudflare"),
  );
  config.notification?.webhooks?.forEach((endpoint, index) => {
    const ref = {
      providerId: endpoint.id,
      providerType: endpoint.type ?? "generic",
    };
    const providerIdentity = identity(endpoint.id, endpoint.type ?? "generic");
    // Webhook URLs commonly contain credentials. The whole URL is a secret slot.
    slot(
      endpoint,
      "url",
      "notification.webhooks.url",
      providerIdentity,
      `notification.webhooks.${index}.url`,
      ref,
    );
    slot(
      endpoint,
      "secret",
      "notification.webhooks.secret",
      identity(providerIdentity, endpoint.url),
      `notification.webhooks.${index}.secret`,
      ref,
    );
    slot(
      endpoint,
      "botToken",
      "notification.webhooks.botToken",
      identity(providerIdentity),
      `notification.webhooks.${index}.botToken`,
      ref,
    );
  });
  return slots;
}

export function redactConfigSecrets(config: SystemConfig): {
  config: SystemConfig;
  configuredSecrets: ConfiguredSecret[];
} {
  const sanitized = structuredClone(config);
  // Legacy credential containers are not part of the new settings contract.
  if (sanitized.ai) {
    delete sanitized.ai.openaiCompatible;
    delete sanitized.ai.agnesAi;
    delete sanitized.ai.provider;
  }
  if (sanitized.imageHosting) {
    delete sanitized.imageHosting.imgbb;
    delete sanitized.imageHosting.ffsky;
  }
  const configuredSecrets = configSecretSlots(sanitized).map((slot) => {
    const { path, providerId, providerType } = slot;
    const configured = Boolean(slot.value.trim());
    slot.set("");
    return { path, providerId, providerType, configured };
  });
  return { config: sanitized, configuredSecrets };
}

function assertUniqueProviders(config: SystemConfig) {
  for (const providers of [
    config.ai?.providers,
    config.imageHosting?.apiProviders,
    config.notification?.webhooks,
  ]) {
    const ids = new Set<string>();
    for (const provider of providers ?? []) {
      if (!provider.id || ids.has(provider.id))
        throw new Error("CONFIG_SECRET_INVALID_PROVIDER_ID");
      ids.add(provider.id);
    }
  }
}

/** Keep uses stable ID+type and connection identity, never array index. */
export function applyConfigSecretActions(
  current: SystemConfig,
  draft: SystemConfig,
  section: ConfigSection,
  actions: readonly ConfigSecretAction[] = [],
  strict = true,
): SystemConfig {
  const next = structuredClone(draft);
  assertUniqueProviders(next);
  const oldSlots = new Map(
    configSecretSlots(current).map((slot) => [secretReferenceKey(slot), slot]),
  );
  const nextSlots = configSecretSlots(next).filter((slot) =>
    slot.path.startsWith(`${section}.`),
  );
  const byKey = new Map(
    nextSlots.map((slot) => [secretReferenceKey(slot), slot]),
  );
  const actionMap = new Map<string, ConfigSecretAction>();
  for (const raw of actions) {
    const action = ConfigSecretActionSchema.parse(raw);
    const key = secretReferenceKey(action);
    if (
      !action.path.startsWith(`${section}.`) ||
      !byKey.has(key) ||
      actionMap.has(key)
    )
      throw new Error("CONFIG_SECRET_INVALID_ACTION");
    actionMap.set(key, action);
  }
  // Resolve credential-bearing webhook URL first, then identity-bound signing secrets.
  for (const slot of nextSlots) {
    const key = secretReferenceKey(slot);
    const action = actionMap.get(key);
    const previous = oldSlots.get(key);
    if (strict && slot.value && slot.value !== SECRET_CLEAR_SENTINEL)
      throw new Error("CONFIG_SECRET_EXPLICIT_ACTION_REQUIRED");
    if (action?.action === "replace") {
      if (!action.value.trim() || action.value === SECRET_CLEAR_SENTINEL)
        throw new Error("CONFIG_SECRET_EMPTY_REPLACEMENT");
      slot.set(action.value);
    } else if (action?.action === "clear") {
      slot.set("");
    } else if (
      !strict &&
      slot.value.trim() &&
      slot.value !== SECRET_CLEAR_SENTINEL
    ) {
      slot.set(slot.value);
    } else {
      let expectedIdentity = slot.identity;
      if (slot.path === "notification.webhooks.secret") {
        const endpoint = next.notification?.webhooks?.find(
          (item) => item.id === slot.providerId,
        );
        expectedIdentity = identity(
          identity(endpoint?.id, endpoint?.type ?? "generic"),
          endpoint?.url,
        );
      }
      if (previous?.value && previous.identity !== expectedIdentity)
        throw new Error("CONFIG_SECRET_PROVIDER_CHANGED");
      slot.set(previous?.value ?? "");
    }
  }
  return next;
}

/** Converts redacted form values to explicit wire intents; blank always means keep. */
export function buildConfigSecretActions(
  config: SystemConfig,
  section: ConfigSection,
): { config: SystemConfig; secrets: ConfigSecretAction[] } {
  const next = structuredClone(config);
  const secrets: ConfigSecretAction[] = [];
  for (const slot of configSecretSlots(next)) {
    if (!slot.path.startsWith(`${section}.`)) continue;
    const { path, providerId, providerType } = slot;
    const reference = { path, providerId, providerType };
    secrets.push(
      slot.value === SECRET_CLEAR_SENTINEL
        ? { ...reference, action: "clear" }
        : slot.value.trim()
          ? { ...reference, action: "replace", value: slot.value }
          : { ...reference, action: "keep" },
    );
    slot.set("");
  }
  return { config: next, secrets };
}

export function hasConfiguredSecret(
  configured: readonly ConfiguredSecret[] | undefined,
  reference: ConfigSecretReference,
): boolean {
  return (
    configured?.some(
      (entry) =>
        secretReferenceKey(entry) === secretReferenceKey(reference) &&
        entry.configured,
    ) ?? false
  );
}

import { z } from "zod";

/** Only these credential slots may participate in the settings secret protocol. */
export const CONFIG_SECRET_PATHS = [
  "email.apiKey",
  "email.password",
  "ai.providers.apiKey",
  "imageHosting.s3.accessKeyId",
  "imageHosting.s3.secretAccessKey",
  "imageHosting.apiProviders.apiKey",
  "imageHosting.telegram.botToken",
  "imageHosting.discord.botToken",
  "imageHosting.huggingface.token",
  "imageHosting.webdav.password",
  "imageHosting.moderation.moderateContentApiKey",
  "challenge.turnstile.secretKey",
  "wechatVerify.fileContent",
  "cloudflareAnalytics.apiToken",
  "notification.webhooks.url",
  "notification.webhooks.secret",
  "notification.webhooks.botToken",
] as const;
export type ConfigSecretPath = (typeof CONFIG_SECRET_PATHS)[number];
export const ConfigSecretReferenceSchema = z.object({
  path: z.enum(CONFIG_SECRET_PATHS),
  providerId: z.string().min(1).max(200).optional(),
  providerType: z.string().min(1).max(100).optional(),
});
export type ConfigSecretReference = z.infer<typeof ConfigSecretReferenceSchema>;
export const ConfigSecretActionSchema = z.discriminatedUnion("action", [
  ConfigSecretReferenceSchema.extend({ action: z.literal("keep") }),
  ConfigSecretReferenceSchema.extend({ action: z.literal("clear") }),
  ConfigSecretReferenceSchema.extend({
    action: z.literal("replace"),
    value: z.string().min(1).max(100000),
  }),
]);
export const SettingsTestSecretFields = {
  expectedRevision: z.number().int().nonnegative().optional(),
  secrets: z.array(ConfigSecretActionSchema).max(500).optional(),
};
export type ConfigSecretAction = z.infer<typeof ConfigSecretActionSchema>;
export type ConfiguredSecret = ConfigSecretReference & { configured: boolean };
/** Form-only intent marker; the browser adapter converts it to an explicit action. */
export const SECRET_CLEAR_SENTINEL = "\u0000settings:explicit-clear\u0000";
export class ConfigSectionConflictError extends Error {
  readonly status = 409;
  readonly code = "CONFIG_SECTION_CONFLICT";
  constructor(readonly section: string) {
    super(`CONFIG_SECTION_CONFLICT:${section}`);
    this.name = "ConfigSectionConflictError";
  }
}
export function isConfigSectionConflict(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes("CONFIG_SECTION_CONFLICT")
  );
}

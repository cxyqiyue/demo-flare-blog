import { z } from "zod";
import { SettingsTestSecretFields } from "@/features/config/config-secrets.schema";

export const TestEmailConnectionSchema = z.object({
  ...SettingsTestSecretFields,
  host: z.string().min(1),
  port: z.number().int().positive(),
  username: z.string().min(1),
  password: z.string(),
  senderAddress: z.email(),
  senderName: z.string().optional(),
});

export type TestEmailConnectionInput = z.infer<
  typeof TestEmailConnectionSchema
>;

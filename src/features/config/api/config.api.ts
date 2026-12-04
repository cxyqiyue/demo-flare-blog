import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { z } from "zod";
import { parseSiteAssetUploadInput } from "@/features/config/config.asset.schema";
import {
  SystemConfigSchema,
  UpdateSystemConfigSectionInputSchema,
  UpdateSystemSettingsSectionInputSchema,
} from "@/features/config/config.schema";
import { isConfigSectionConflict } from "@/features/config/config-secrets.schema";
import * as ConfigService from "@/features/config/service/config.service";
import { adminMiddleware, superAdminMiddleware } from "@/lib/middlewares";
import { m } from "@/paraglide/messages";

/** Legacy shape retained for callers; stored credentials never cross this boundary. */
export const getSystemConfigFn = createServerFn()
  .middleware([superAdminMiddleware])
  .handler(
    async ({ context }) =>
      (await ConfigService.getSystemSettings(context)).config,
  );

export const getSystemSettingsFn = createServerFn()
  .middleware([superAdminMiddleware])
  .handler(({ context }) => ConfigService.getSystemSettings(context));

export const updateSystemSettingsSectionFn = createServerFn({ method: "POST" })
  .middleware([superAdminMiddleware])
  .inputValidator(UpdateSystemSettingsSectionInputSchema)
  .handler(async ({ context, data }) => {
    try {
      return await ConfigService.updateSystemSettingsSection(context, data);
    } catch (error) {
      if (isConfigSectionConflict(error)) setResponseStatus(409);
      throw error;
    }
  });

/** Credential-free overview for ordinary admins; full config remains super-admin-only. */
export const getAdminSystemConfigSummaryFn = createServerFn()
  .middleware([adminMiddleware])
  .handler(({ context }) => ConfigService.getAdminSystemConfigSummary(context));

export const updateSystemConfigFn = createServerFn({
  method: "POST",
})
  .middleware([superAdminMiddleware])
  .inputValidator(SystemConfigSchema)
  .handler(({ context, data }) =>
    ConfigService.updateSystemConfig(context, data),
  );

export const updateSystemConfigSectionFn = createServerFn({
  method: "POST",
})
  .middleware([superAdminMiddleware])
  .inputValidator(UpdateSystemConfigSectionInputSchema)
  .handler(({ context, data }) =>
    ConfigService.updateSystemConfigSection(context, data),
  );

const SiteAssetUploadInputSchema = z.instanceof(FormData);

export const uploadSiteAssetFn = createServerFn({
  method: "POST",
})
  .middleware([superAdminMiddleware])
  .inputValidator(SiteAssetUploadInputSchema)
  .handler(async ({ data, context }) => {
    const input = parseSiteAssetUploadInput(data, m);
    return ConfigService.uploadSiteAsset(context, input);
  });

import { setResponseStatus } from "@tanstack/react-start/server";
import { isConfigSectionConflict } from "../config-secrets.schema";
import * as ConfigService from "../service/config.service";

/** Keep HTTP conflict semantics consistent for settings connection-test adapters. */
export async function resolveSettingsTestConfig(
  ...args: Parameters<typeof ConfigService.resolveSettingsTestConfig>
) {
  try {
    return await ConfigService.resolveSettingsTestConfig(...args);
  } catch (error) {
    if (isConfigSectionConflict(error)) setResponseStatus(409);
    throw error;
  }
}

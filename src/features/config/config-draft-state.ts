import type { QueryClient } from "@tanstack/react-query";
import type { SystemSettingsDto } from "./config.dto";
import type {
  ConfigSection,
  ConfigSectionRevisions,
  SystemConfig,
} from "./config.schema";
import { buildConfigSecretActions } from "./config-secrets";

// A QueryClient belongs to one app/session. Share the form's acknowledged
// revisions with connection tests without allowing background refetch rebases.
const baselines = new WeakMap<QueryClient, ConfigSectionRevisions>();
export function setSettingsDraftRevisions(
  client: QueryClient,
  revisions: ConfigSectionRevisions,
) {
  baselines.set(client, revisions);
}
export function prepareSettingsTestInput(
  client: QueryClient,
  section: ConfigSection,
  draft: SystemConfig,
) {
  const snapshot = client.getQueryData<SystemSettingsDto>(["config", "system"]);
  const revision =
    baselines.get(client)?.[section] ?? snapshot?.sectionRevisions[section];
  if (revision === undefined)
    throw new Error("System configuration has not loaded");
  return {
    ...buildConfigSecretActions(draft, section),
    expectedRevision: revision,
  };
}

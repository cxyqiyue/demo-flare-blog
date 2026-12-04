import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useReducer, useRef } from "react";
import { CHALLENGE_KEYS } from "@/features/challenge/queries";
import { updateSystemSettingsSectionFn } from "@/features/config/api/config.api";
import {
  CONFIG_SECTIONS,
  type ConfigSectionRevisions,
  type SystemConfig,
  type UpdateSystemConfigSectionInput,
  type UpdateSystemSettingsSectionInput,
} from "@/features/config/config.schema";
import { setSettingsDraftRevisions } from "@/features/config/config-draft-state";
import { buildConfigSecretActions } from "@/features/config/config-secrets";
import { CONFIG_KEYS, systemConfigQuery } from "@/features/config/queries";
import type { SystemSettingsDto } from "../config.dto";

const MEDIA_PROVIDERS_KEY = ["media", "providers"] as const;

export function useSystemSetting() {
  const queryClient = useQueryClient();
  const { data, isLoading, isFetching, error, refetch } =
    useQuery(systemConfigQuery);
  const baseline = useRef<ConfigSectionRevisions | undefined>(undefined);
  const [, refreshBaseline] = useReducer((version) => version + 1, 0);
  if (!baseline.current && data)
    baseline.current = { ...data.sectionRevisions };
  if (baseline.current)
    setSettingsDraftRevisions(queryClient, baseline.current);
  const hasLoadedSettings = data !== undefined;
  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: CONFIG_KEYS.system }),
      queryClient.invalidateQueries({ queryKey: CONFIG_KEYS.site }),
      queryClient.removeQueries({ queryKey: CHALLENGE_KEYS.fullSiteLocked }),
      queryClient.invalidateQueries({ queryKey: MEDIA_PROVIDERS_KEY }),
    ]);
  };
  const saveSection = async (input: {
    data: UpdateSystemConfigSectionInput;
  }) => {
    if (!data || !baseline.current)
      throw new Error("System configuration has not loaded");
    const section = input.data.section;
    const draft = { [section]: input.data.data } as SystemConfig;
    const prepared = buildConfigSecretActions(draft, section);
    const request = {
      ...input.data,
      data: prepared.config[section],
      expectedRevision: baseline.current[section],
      ...(section === "email" && input.data.emailNotifications
        ? { expectedNotificationRevision: baseline.current.notification }
        : {}),
      secrets: prepared.secrets,
    } as UpdateSystemSettingsSectionInput;
    const result = await updateSystemSettingsSectionFn({ data: request });
    // Refetches may update untouched fields but never rebase a dirty section's revision.
    baseline.current[section] = result.settings.sectionRevisions[section];
    if (section === "email" && input.data.emailNotifications)
      baseline.current.notification =
        result.settings.sectionRevisions.notification;
    queryClient.setQueryData<SystemSettingsDto>(
      CONFIG_KEYS.system,
      result.settings,
    );
    return result;
  };
  const sectionMutation = useMutation({
    mutationFn: saveSection,
    onSuccess: invalidate,
  });
  const saveMutation = useMutation({
    mutationFn: async (input: { data: SystemConfig }) => {
      if (!data) throw new Error("System configuration has not loaded");
      let receipt;
      for (const section of CONFIG_SECTIONS) {
        if (input.data[section] === undefined) continue;
        receipt = await saveSection({
          data: {
            section,
            data: input.data[section],
          } as UpdateSystemConfigSectionInput,
        });
      }
      return receipt;
    },
    onSuccess: invalidate,
  });
  return {
    settings: data?.config,
    settingsSnapshot: data,
    sectionRevisions: baseline.current,
    configuredSecrets: data?.configuredSecrets,
    isLoading,
    isFetching,
    hasLoadedSettings,
    error,
    refetch: async () => {
      const result = await refetch();
      // An explicit reload acknowledges the new revision; background refetch does not.
      if (result.isSuccess && result.data) {
        baseline.current = { ...result.data.sectionRevisions };
        setSettingsDraftRevisions(queryClient, baseline.current);
        // The query may have notified React before the reload was acknowledged.
        refreshBaseline();
      }
      return result;
    },
    saveSettings: saveMutation.mutateAsync,
    saveSettingsSection: sectionMutation.mutateAsync,
  };
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CHALLENGE_KEYS } from "@/features/challenge/queries";
import {
  updateSystemConfigFn,
  updateSystemConfigSectionFn,
} from "@/features/config/api/config.api";
import { CONFIG_KEYS, systemConfigQuery } from "@/features/config/queries";

const MEDIA_PROVIDERS_KEY = ["media", "providers"] as const;

export function useSystemSetting() {
  const queryClient = useQueryClient();

  const { data, isLoading, isFetching, error, refetch } =
    useQuery(systemConfigQuery);
  // A failed background refetch still has valid data. Initial defaults do not.
  const hasLoadedSettings = data !== undefined;

  const invalidateMediaProviders = () =>
    queryClient.invalidateQueries({ queryKey: MEDIA_PROVIDERS_KEY });

  const saveMutation = useMutation({
    mutationFn: (input: Parameters<typeof updateSystemConfigFn>[0]) => {
      if (!hasLoadedSettings) {
        throw new Error("System configuration has not loaded");
      }
      return updateSystemConfigFn(input);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CONFIG_KEYS.system }),
        queryClient.invalidateQueries({ queryKey: CONFIG_KEYS.site }),
        queryClient.removeQueries({ queryKey: CHALLENGE_KEYS.fullSiteLocked }),
        invalidateMediaProviders(),
      ]);
    },
  });

  const saveSectionMutation = useMutation({
    mutationFn: (input: Parameters<typeof updateSystemConfigSectionFn>[0]) => {
      if (!hasLoadedSettings) {
        throw new Error("System configuration has not loaded");
      }
      return updateSystemConfigSectionFn(input);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CONFIG_KEYS.system }),
        queryClient.invalidateQueries({ queryKey: CONFIG_KEYS.site }),
        queryClient.removeQueries({ queryKey: CHALLENGE_KEYS.fullSiteLocked }),
        invalidateMediaProviders(),
      ]);
    },
  });

  return {
    settings: data,
    isLoading,
    isFetching,
    hasLoadedSettings,
    error,
    refetch,
    saveSettings: saveMutation.mutateAsync,
    saveSettingsSection: saveSectionMutation.mutateAsync,
  };
}

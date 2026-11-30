import { useCallback, useEffect, useRef } from "react";
import type { FieldValues, UseFormReset } from "react-hook-form";

/**
 * Synchronize fetched config into a form, while shielding in-flight saves from
 * the refetch that they trigger. The save callback owns advancing the baseline.
 */
export function useSystemConfigFormSync<T extends FieldValues>(
  settings: T | undefined,
  reset: UseFormReset<T>,
  isFlare: boolean,
) {
  const saveInProgressRef = useRef(false);
  const latestSettingsRef = useRef(settings);
  const appliedSettingsRef = useRef<T | undefined>(undefined);

  useEffect(() => {
    latestSettingsRef.current = settings;
    if (settings && !saveInProgressRef.current) {
      reset(settings, isFlare ? { keepDirtyValues: true } : undefined);
      appliedSettingsRef.current = settings;
    }
  }, [settings, reset, isFlare]);

  return useCallback(
    async <R>(save: () => Promise<R>): Promise<R> => {
      saveInProgressRef.current = true;
      try {
        return await save();
      } finally {
        saveInProgressRef.current = false;
        const latestSettings = latestSettingsRef.current;
        if (latestSettings && latestSettings !== appliedSettingsRef.current) {
          reset(
            latestSettings,
            isFlare ? { keepDirtyValues: true } : undefined,
          );
          appliedSettingsRef.current = latestSettings;
        }
      }
    },
    [isFlare, reset],
  );
}

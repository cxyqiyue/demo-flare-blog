import { useQuery } from "@tanstack/react-query";
import { hasConfiguredSecret } from "../config-secrets";
import {
  type ConfigSecretReference,
  SECRET_CLEAR_SENTINEL,
} from "../config-secrets.schema";
import { systemConfigQuery } from "../queries";

export function useSettingsSecrets() {
  const { data } = useQuery(systemConfigQuery);
  return (value: string | undefined, reference: ConfigSecretReference) =>
    value !== SECRET_CLEAR_SENTINEL &&
    (!!value?.trim() ||
      hasConfiguredSecret(data?.configuredSecrets, reference));
}

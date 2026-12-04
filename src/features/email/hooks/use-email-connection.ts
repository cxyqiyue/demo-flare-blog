import { useMutation, useQueryClient } from "@tanstack/react-query";
import { prepareSettingsTestInput } from "@/features/config/config-draft-state";
import { testEmailConnectionFn } from "@/features/email/api/email.api";
import type { TestEmailConnectionInput } from "@/features/email/email.schema";

export function useEmailConnection() {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (options: { data: TestEmailConnectionInput }) => {
      const prepared = prepareSettingsTestInput(client, "email", {
        email: options.data,
      });
      return testEmailConnectionFn({
        data: {
          ...options.data,
          password: prepared.config.email?.password ?? "",
          expectedRevision: prepared.expectedRevision,
          secrets: prepared.secrets,
        },
      });
    },
  });

  return {
    testEmailConnection: mutation.mutateAsync,
  };
}

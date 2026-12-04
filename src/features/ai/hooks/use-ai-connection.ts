import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TestAiConnectionInput } from "@/features/ai/ai.schema";
import { testAiConnectionFn } from "@/features/ai/api/ai.api";
import { prepareSettingsTestInput } from "@/features/config/config-draft-state";
import { aiConnectionDraft } from "@/features/config/config-test-input";

export function useAiConnection() {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (options: { data: TestAiConnectionInput }) => {
      const prepared = prepareSettingsTestInput(
        client,
        "ai",
        aiConnectionDraft(options.data),
      );
      return testAiConnectionFn({
        data: {
          ...options.data,
          apiKey: prepared.config.ai?.providers?.[0]?.apiKey,
          expectedRevision: prepared.expectedRevision,
          secrets: prepared.secrets,
        },
      });
    },
  });

  return {
    testAiConnection: mutation.mutateAsync,
  };
}

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { prepareSettingsTestInput } from "@/features/config/config-draft-state";
import {
  imageHostingConnectionDraft,
  imageHostingConnectionValues,
} from "@/features/config/config-test-input";
import { testImageHostingConnectionFn } from "@/features/image-hosting/api/image-hosting.api";
import type { TestImageHostingConnectionInput } from "@/features/image-hosting/image-hosting.schema";

export function useImageHostingConnection() {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (options: { data: TestImageHostingConnectionInput }) => {
      const prepared = prepareSettingsTestInput(
        client,
        "imageHosting",
        imageHostingConnectionDraft(options.data),
      );
      return testImageHostingConnectionFn({
        data: {
          ...imageHostingConnectionValues(options.data, prepared.config),
          expectedRevision: prepared.expectedRevision,
          secrets: prepared.secrets,
        },
      });
    },
  });

  return {
    testImageHostingConnection: mutation.mutateAsync,
  };
}

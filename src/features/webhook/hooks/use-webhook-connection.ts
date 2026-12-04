import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SystemConfig } from "@/features/config/config.schema";
import { prepareSettingsTestInput } from "@/features/config/config-draft-state";

type NotificationWebhookEndpoint = NonNullable<
  NonNullable<SystemConfig["notification"]>["webhooks"]
>[number];

import {
  listTelegramChatsFn,
  testWebhookFn,
} from "@/features/webhook/api/webhook.api";

export function useWebhookConnection() {
  const client = useQueryClient();
  const prepare = (endpoint: NotificationWebhookEndpoint) =>
    prepareSettingsTestInput(client, "notification", {
      notification: { webhooks: [endpoint] },
    });
  const mutation = useMutation({
    mutationFn: (options: {
      data: { endpoint: NotificationWebhookEndpoint };
    }) => {
      const prepared = prepare(options.data.endpoint);
      return testWebhookFn({
        data: {
          endpoint: prepared.config.notification!.webhooks![0],
          expectedRevision: prepared.expectedRevision,
          secrets: prepared.secrets,
        },
      });
    },
  });
  const chats = useMutation({
    mutationFn: (options: {
      data: { token: string; endpoint: NotificationWebhookEndpoint };
    }) => {
      const prepared = prepare(options.data.endpoint);
      return listTelegramChatsFn({
        data: {
          token: "",
          endpoint: prepared.config.notification!.webhooks![0],
          expectedRevision: prepared.expectedRevision,
          secrets: prepared.secrets,
        },
      });
    },
  });

  return {
    testWebhook: mutation.mutateAsync,
    testingEndpointId: mutation.variables?.data.endpoint.id,
    isTesting: mutation.isPending,
    listTelegramChats: chats.mutateAsync,
    isFindingChats: chats.isPending,
  };
}

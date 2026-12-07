import * as ConfigRepo from "@/features/config/data/config.data";
import * as ConfigService from "@/features/config/service/config.service";
import { createEmailMessageFromNotification } from "@/features/email/service/email-message.mapper";
import type { NotificationEvent } from "@/features/notification/notification.schema";
import {
  ADMIN_NOTIFICATION_EVENTS,
  notificationEventSchema,
  USER_NOTIFICATION_EVENTS,
} from "@/features/notification/notification.schema";
import {
  canDeliverComment,
  captureCommentDeliveryAccess,
} from "@/features/notification/service/content-delivery-access";
import type { NotificationWebhookEventType } from "@/features/webhook/webhook.schema";
import { isNotificationWebhookEventType } from "@/features/webhook/webhook.schema";
import { serverEnv } from "@/lib/env/server.env";

function isAdminNotificationEvent(
  event: NotificationEvent,
): event is Extract<
  NotificationEvent,
  { type: (typeof ADMIN_NOTIFICATION_EVENTS)[number] }
> {
  return ADMIN_NOTIFICATION_EVENTS.some((type) => type === event.type);
}

function isUserNotificationEvent(
  event: NotificationEvent,
): event is Extract<
  NotificationEvent,
  { type: (typeof USER_NOTIFICATION_EVENTS)[number] }
> {
  return USER_NOTIFICATION_EVENTS.some((type) => type === event.type);
}

function getMatchedWebhookEndpoints(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
  eventType: NotificationWebhookEventType,
) {
  return (
    config?.notification?.webhooks?.filter(
      (endpoint) => endpoint.enabled && endpoint.events.includes(eventType),
    ) ?? []
  );
}

async function enqueueEmailNotification(
  context: DbContext,
  event: NotificationEvent,
) {
  if ("postTitle" in event.data) {
    const reply =
      "replyNotificationAccess" in event.data
        ? event.data.replyNotificationAccess
        : undefined;
    if (
      !(await canDeliverComment(context, event.data.commentDeliveryAccess, {
        publicOnly: false,
        recipientEmail: event.data.to,
        recipientUserId:
          reply && "recipientUserId" in reply
            ? reply.recipientUserId
            : undefined,
      }))
    )
      return;
  }
  const emailMessage = createEmailMessageFromNotification(
    event,
    serverEnv(context.env).LOCALE,
  );
  await context.env.QUEUE.send({
    type: "EMAIL",
    data: emailMessage,
  });
}

async function enqueueWebhookNotification(
  context: DbContext & { executionCtx: ExecutionContext },
  event: Extract<NotificationEvent, { type: NotificationWebhookEventType }>,
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
) {
  const endpoints = getMatchedWebhookEndpoints(config, event.type);

  await Promise.all(
    endpoints.map((endpoint) =>
      context.env.QUEUE.send({
        type: "WEBHOOK",
        data: {
          endpointId: endpoint.id,
          type: endpoint.type ?? "generic",
          url: endpoint.type === "telegram" ? "" : endpoint.url.trim(),
          secret: endpoint.secret,
          botToken: endpoint.botToken,
          chatId: endpoint.chatId,
          template: endpoint.template,
          event,
        },
      }),
    ),
  );
}

export async function publishNotificationEvent(
  context: DbContext & { executionCtx: ExecutionContext },
  event: NotificationEvent,
) {
  let parsed = notificationEventSchema.parse(event);
  if ("postTitle" in parsed.data) {
    const access = await captureCommentDeliveryAccess(context, parsed);
    if (!access) return;
    parsed = notificationEventSchema.parse({
      ...parsed,
      data: { ...parsed.data, commentDeliveryAccess: access },
    });
  }
  const config = ConfigService.resolveSystemConfig(
    await ConfigRepo.getSystemConfig(context.db),
  );
  const adminEmailEnabled =
    config?.notification?.admin?.channels?.email ?? true;
  const adminWebhookEnabled =
    config?.notification?.admin?.channels?.webhook ?? true;
  const userEmailEnabled = config?.notification?.user?.emailEnabled ?? true;

  if (isUserNotificationEvent(parsed)) {
    if (!userEmailEnabled) {
      return;
    }

    await enqueueEmailNotification(context, parsed);
    console.log(
      JSON.stringify({
        level: "info",
        message: "Notification published",
        eventType: parsed.type,
        deliveries: { email: true },
      }),
    );
    return;
  }

  if (isAdminNotificationEvent(parsed)) {
    // Complete asynchronous access checks before starting any channel. Once a
    // delivery starts, Promise.all must observe its rejection in the same turn.
    const replyWebhookAllowed =
      !("postTitle" in parsed.data) ||
      (await canDeliverComment(context, parsed.data.commentDeliveryAccess, {
        publicOnly: true,
      }));
    const deliverWebhook = adminWebhookEnabled && replyWebhookAllowed;
    const deliveries: Array<Promise<void>> = [];
    if (adminEmailEnabled) {
      deliveries.push(enqueueEmailNotification(context, parsed));
    }
    if (deliverWebhook && isNotificationWebhookEventType(parsed)) {
      deliveries.push(enqueueWebhookNotification(context, parsed, config));
    }

    console.log(
      JSON.stringify({
        level: "info",
        message: "Notification published",
        eventType: parsed.type,
        deliveries: {
          email: adminEmailEnabled,
          webhook: deliverWebhook,
        },
      }),
    );
    await Promise.all(deliveries);
    return;
  }

  // Cloudflare 用量告警不经过发布器扇出：由用量告警服务按
  // cloudflareAnalytics.alert 配置直接发送邮件/webhook。
  if (parsed.type === "cloudflare.usage_alert") {
    return;
  }

  parsed satisfies never;
}

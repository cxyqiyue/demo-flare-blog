import { z } from "zod";
import {
  contentDeliveryAccessSchema,
  notificationEventSchema,
  replyNotificationAccessSchema,
} from "@/features/notification/notification.schema";
import { webhookTypeSchema } from "@/features/webhook/webhook.schema";
import { EMAIL_UNSUBSCRIBE_TYPES } from "@/lib/db/schema";

const emailDataSchema = z
  .object({
    version: z.literal(1),
    purpose: z.enum([
      "authentication",
      "subscription",
      "notification",
      "announcement",
      "system",
    ]),
    notificationEvent: notificationEventSchema.optional(),
    subscriptionAccess: z
      .object({
        recipientUserId: z.string().min(1),
        target: contentDeliveryAccessSchema,
      })
      .optional(),
    to: z.string().min(1),
    subject: z.string(),
    html: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
    idempotencyKey: z.string().optional(),
    replyNotificationAccess: replyNotificationAccessSchema.optional(),
    unsubscribe: z
      .object({ userId: z.string(), type: z.enum(EMAIL_UNSUBSCRIBE_TYPES) })
      .optional(),
  })
  .superRefine((data, ctx) => {
    const invalid = () =>
      ctx.addIssue({
        code: "custom",
        message: "Invalid email purpose metadata",
      });
    switch (data.purpose) {
      case "subscription":
        if (
          !data.subscriptionAccess ||
          data.subscriptionAccess.target.kind === "about" ||
          data.notificationEvent ||
          data.replyNotificationAccess ||
          data.unsubscribe
        )
          invalid();
        break;
      case "notification": {
        const event = data.notificationEvent;
        if (
          !event ||
          data.subscriptionAccess ||
          !("to" in event.data) ||
          event.data.to !== data.to
        ) {
          invalid();
          break;
        }
        if (
          "postTitle" in event.data &&
          (!event.data.commentDeliveryAccess ||
            event.data.commentId !== event.data.commentDeliveryAccess.commentId)
        )
          invalid();
        if (
          event.type === "comment.reply_to_admin_published" ||
          event.type === "comment.reply_to_user_published"
        ) {
          if (
            !event.data.replyNotificationAccess ||
            JSON.stringify(data.replyNotificationAccess) !==
              JSON.stringify(event.data.replyNotificationAccess) ||
            data.unsubscribe?.type !== "reply_notification" ||
            data.unsubscribe.userId !==
              event.data.replyNotificationAccess.recipientUserId
          )
            invalid();
        } else if (data.replyNotificationAccess || data.unsubscribe) invalid();
        break;
      }
      default:
        // A rendered notification cannot bypass revocation by changing its purpose.
        if (
          data.subscriptionAccess ||
          data.notificationEvent ||
          data.replyNotificationAccess ||
          data.unsubscribe?.type === "reply_notification"
        )
          invalid();
    }
  });

/** Unmarked rendered mail is intentionally discarded, including old auth/announcement mail. */
export const emailMessageSchema = z.object({
  type: z.literal("EMAIL"),
  data: emailDataSchema,
});

export const webhookMessageSchema = z.object({
  type: z.literal("WEBHOOK"),
  data: z.object({
    endpointId: z.string(),
    type: webhookTypeSchema.default("generic"),
    url: z.union([z.url(), z.literal("")]),
    secret: z.string().optional(),
    botToken: z.string().optional(),
    chatId: z.string().optional(),
    template: z.string().optional(),
    event: notificationEventSchema,
  }),
});

export const postAutoSnapshotMessageSchema = z.object({
  type: z.literal("POST_AUTO_SNAPSHOT"),
  data: z.object({
    postId: z.number().int().positive(),
    quietWindowSeconds: z.number().int().positive().optional(),
  }),
});

export const pageviewMessageSchema = z.object({
  type: z.literal("PAGEVIEW"),
  data: z.object({
    postId: z.number().int().positive(),
    visitorHash: z.string(),
  }),
});

export const queueMessageSchema = z.discriminatedUnion("type", [
  emailMessageSchema,
  webhookMessageSchema,
  postAutoSnapshotMessageSchema,
  pageviewMessageSchema,
]);
export type QueueMessage = z.infer<typeof queueMessageSchema>;
export type EmailMessage = z.infer<typeof emailMessageSchema>;
export type WebhookMessage = z.infer<typeof webhookMessageSchema>;
export type PostAutoSnapshotMessage = z.infer<
  typeof postAutoSnapshotMessageSchema
>;
export type PageviewMessage = z.infer<typeof pageviewMessageSchema>;

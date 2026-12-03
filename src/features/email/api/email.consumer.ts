import { eq } from "drizzle-orm";
import * as ConfigRepo from "@/features/config/data/config.data";
import { resolveSystemConfig } from "@/features/config/service/config.service";
import { sendEmail } from "@/features/email/service/email.service";
import {
  canDeliverComment,
  canDeliverContent,
} from "@/features/notification/service/content-delivery-access";
import {
  getBlogSubscription,
  hasUsableEmail,
} from "@/features/subscription/data/subscription.data";
import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { emailMessageSchema } from "@/lib/queue/queue.schema";

export async function handleEmailMessage(
  context: { env: Env; executionCtx: ExecutionContext },
  input: unknown,
): Promise<void> {
  // Legacy rendered-only mail has no trustworthy purpose or revocation context.
  // Discard once, including old authentication/announcement mail; request it anew.
  const parsed = emailMessageSchema.safeParse({ type: "EMAIL", data: input });
  if (!parsed.success) return;
  const data = parsed.data.data;
  const db = getDb(context.env);
  if (data.purpose === "subscription") {
    const access = data.subscriptionAccess;
    if (!access) return;
    let allowed: boolean;
    try {
      const [recipient, config] = await Promise.all([
        db.query.user.findFirst({ where: eq(user.id, access.recipientUserId) }),
        ConfigRepo.getSystemConfig(db).then(resolveSystemConfig),
      ]);
      allowed =
        !!recipient &&
        hasUsableEmail(recipient.email) &&
        recipient.email.trim().toLowerCase() === data.to.trim().toLowerCase() &&
        !recipient.banned &&
        !(recipient.banExpires && recipient.banExpires > new Date()) &&
        (!!config?.subscription?.allUserNotifyEnabled ||
          !!(await getBlogSubscription(db, recipient.id))) &&
        (await canDeliverContent({ db, env: context.env }, access.target, {
          publicOnly: true,
        }));
    } catch {
      throw new Error("Subscription delivery access check failed");
    }
    if (!allowed) return;
  } else if (data.purpose === "notification") {
    const event = data.notificationEvent;
    if (!event || !("to" in event.data)) return;
    let allowed: boolean;
    try {
      const config = resolveSystemConfig(await ConfigRepo.getSystemConfig(db));
      const userEvent =
        event.type === "comment.reply_to_user_published" ||
        event.type === "friend_link.approved" ||
        event.type === "friend_link.rejected";
      allowed = userEvent
        ? (config?.notification?.user?.emailEnabled ?? true)
        : (config?.notification?.admin?.channels?.email ?? true);
      if (allowed && "postTitle" in event.data) {
        const reply =
          "replyNotificationAccess" in event.data
            ? event.data.replyNotificationAccess
            : undefined;
        allowed = await canDeliverComment(
          { db, env: context.env },
          event.data.commentDeliveryAccess,
          {
            publicOnly: false,
            recipientEmail: data.to,
            recipientUserId: reply?.recipientUserId,
          },
        );
      }
    } catch {
      throw new Error("Notification delivery access check failed");
    }
    if (!allowed) return;
  }
  const result = await sendEmail({ db, ...context }, data);
  if (result.error) {
    const reason = result.error.reason;
    switch (reason) {
      case "SEND_FAILED":
        throw new Error("邮件发送失败 (SEND_FAILED)");
      case "EMAIL_DISABLED":
        return;
      default:
        reason satisfies never;
    }
  }
}

import { sendEmail } from "@/features/email/service/email.service";
import { canDeliverReplyNotification } from "@/features/notification/service/reply-notification-access";
import { getDb } from "@/lib/db";
import type { EmailMessage } from "@/lib/queue/queue.schema";

export async function handleEmailMessage(
  context: {
    env: Env;
    executionCtx: ExecutionContext;
  },
  data: EmailMessage["data"],
): Promise<void> {
  const db = getDb(context.env);
  if (
    data.replyNotificationAccess ||
    data.unsubscribe?.type === "reply_notification"
  ) {
    let allowed: boolean;
    try {
      allowed = await canDeliverReplyNotification(
        { db, env: context.env },
        data.replyNotificationAccess,
        data.to,
      );
    } catch {
      // Do not leak database errors or identities into queue diagnostics; retry later.
      throw new Error("Reply notification access check failed");
    }
    if (!allowed) {
      console.log(
        JSON.stringify({
          event: "email_skipped",
          reason: data.replyNotificationAccess
            ? "target_not_readable"
            : "reply_access_metadata_missing",
        }),
      );
      return;
    }
  }
  const result = await sendEmail({ db, ...context }, data);

  if (result.error) {
    const reason = result.error.reason;
    switch (reason) {
      case "SEND_FAILED":
        throw new Error("邮件发送失败 (SEND_FAILED)");
      case "EMAIL_DISABLED":
        console.log(
          JSON.stringify({ event: "email_skipped", reason: "email_disabled" }),
        );
        return;
      default: {
        reason satisfies never;
      }
    }
  }
}

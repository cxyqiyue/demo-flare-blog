import { sendEmail } from "@/features/email/service/email.service";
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

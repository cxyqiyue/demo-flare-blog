import { type AuthType, WorkerMailer } from "worker-mailer";
import * as ConfigService from "@/features/config/service/config.service";
import * as EmailData from "@/features/email/data/email.data";
import type { TestEmailConnectionInput } from "@/features/email/email.schema";
import {
  generateUnsubscribeToken,
  verifyUnsubscribeToken,
} from "@/features/email/email.utils";
import type { EmailUnsubscribeType } from "@/lib/db/schema";
import { isNotInProduction, serverEnv } from "@/lib/env/server.env";
import { err, ok } from "@/lib/errors";
import { m } from "@/paraglide/messages";

type ConfiguredEmailConfig = {
  host: string;
  port: number;
  username: string;
  password: string;
  senderAddress: string;
  senderName?: string;
};

function resolveTransportSecurity(port: number) {
  return {
    secure: port === 465,
    startTls: port !== 465,
  };
}

function getSmtpAuthTypes(): AuthType[] {
  return ["plain", "login", "cram-md5"];
}

function resolveEmailFailureReason(error: unknown) {
  const raw = error instanceof Error ? error.message : "";

  if (/Failed to connect to SMTP server/i.test(raw)) {
    return "connect_failed";
  }
  if (/Failed to start TLS/i.test(raw)) {
    return "tls_failed";
  }
  if (
    /smtp server requires authentication|Invalid login|No supported auth method|Failed to (plain|login) authentication/i.test(
      raw,
    )
  ) {
    return "auth_failed";
  }
  if (/Failed to (EHLO|HELO)/i.test(raw)) {
    return "ehlo_failed";
  }
  return "send_failed";
}

function resolveEmailErrorMessage(error: unknown, locale: "zh" | "en"): string {
  switch (resolveEmailFailureReason(error)) {
    case "connect_failed":
      return m.settings_email_error_connect({}, { locale });
    case "tls_failed":
      return m.settings_email_error_tls({}, { locale });
    case "auth_failed":
      return m.settings_email_error_auth({}, { locale });
    case "ehlo_failed":
      return m.settings_email_error_ehlo({}, { locale });
    default: {
      const raw = error instanceof Error ? error.message : "";
      return raw
        ? m.settings_email_error_send({ message: raw }, { locale })
        : m.settings_email_unknown_error({}, { locale });
    }
  }
}

function isEmailConfigured(
  email:
    | {
        host?: string;
        port?: number;
        username?: string;
        password?: string;
        senderAddress?: string;
        senderName?: string;
      }
    | null
    | undefined,
): email is ConfiguredEmailConfig {
  return !!(
    email?.host?.trim() &&
    email.port &&
    email.username?.trim() &&
    email.password?.trim() &&
    email.senderAddress?.trim()
  );
}

export async function testEmailConnection(
  context: DbContext,
  data: TestEmailConnectionInput,
) {
  try {
    const { ADMIN_EMAIL, LOCALE } = serverEnv(context.env);
    const { host, password, port, senderAddress, senderName, username } = data;
    const security = resolveTransportSecurity(port);

    await WorkerMailer.send(
      {
        host,
        port,
        authType: getSmtpAuthTypes(),
        credentials: {
          username,
          password,
        },
        ...security,
      },
      {
        from: {
          name: senderName,
          email: senderAddress,
        },
        to: ADMIN_EMAIL,
        subject: m.settings_email_test_mail_subject({}, { locale: LOCALE }),
        html: `<p>${m.settings_email_test_mail_body({}, { locale: LOCALE })}</p>`,
      },
    );

    return ok({ success: true });
  } catch (error) {
    const locale = serverEnv(context.env).LOCALE;
    const errorMessage = resolveEmailErrorMessage(error, locale);
    console.error(
      JSON.stringify({
        event: "email_test_connection_failed",
        host: data.host,
        port: data.port,
        reason: resolveEmailFailureReason(error),
      }),
    );
    return err({ reason: "SEND_FAILED", message: errorMessage });
  }
}

export async function unsubscribeByToken(
  context: DbContext,
  data: {
    userId: string;
    type: EmailUnsubscribeType;
    token: string;
  },
) {
  const { BETTER_AUTH_SECRET } = serverEnv(context.env);
  const isValid = await verifyUnsubscribeToken(
    BETTER_AUTH_SECRET,
    data.userId,
    data.type,
    data.token,
  );

  if (!isValid) {
    return err({ reason: "INVALID_OR_EXPIRED_TOKEN" });
  }

  await EmailData.unsubscribe(context.db, data.userId, data.type);
  return ok({ success: true });
}

export async function getReplyNotificationStatus(
  context: DbContext,
  userId: string,
) {
  const unsubscribed = await EmailData.isUnsubscribed(
    context.db,
    userId,
    "reply_notification",
  );
  return { enabled: !unsubscribed };
}

export async function getNotificationConfig(
  context: DbContext & { executionCtx: ExecutionContext },
) {
  const config = await ConfigService.getSystemConfig(context);

  return {
    userEmailEnabled: config?.notification?.user?.emailEnabled ?? true,
  };
}

export async function toggleReplyNotification(
  context: DbContext,
  data: { userId: string; enabled: boolean },
) {
  if (data.enabled) {
    await EmailData.subscribe(context.db, data.userId, "reply_notification");
  } else {
    await EmailData.unsubscribe(context.db, data.userId, "reply_notification");
  }
  return { success: true };
}

export async function sendEmail(
  context: DbContext & { executionCtx: ExecutionContext },
  options: {
    to: string;
    subject: string;
    html: string;
    headers?: Record<string, string>;
    idempotencyKey?: string;
    unsubscribe?: {
      userId: string;
      type: EmailUnsubscribeType;
    };
  },
) {
  if (options.unsubscribe) {
    const unsubscribed = await EmailData.isUnsubscribed(
      context.db,
      options.unsubscribe.userId,
      options.unsubscribe.type,
    );

    if (unsubscribed) {
      console.log(
        JSON.stringify({
          event: "email_skipped",
          reason: "user_unsubscribed",
          type: options.unsubscribe.type,
        }),
      );
      return ok({ success: true });
    }
  }

  if (isNotInProduction(context.env)) {
    console.log(
      `[EMAIL_SERVICE] 开发环境跳过发送至 ${options.to} 的邮件：${options.subject}:\n${options.html}`,
    );
    return ok({ success: true });
  }

  const config = await ConfigService.getSystemConfig(context);
  const email = config?.email;

  if (!isEmailConfigured(email)) {
    console.warn(
      JSON.stringify({ event: "email_skipped", reason: "email_disabled" }),
    );
    return err({ reason: "EMAIL_DISABLED" });
  }

  // 带退订能力的邮件：追加退订链接 footer + List-Unsubscribe 头，
  // 否则退订机制（仅退订后可过滤）对收件人是死路。
  let html = options.html;
  let headers = options.headers ? { ...options.headers } : {};
  if (options.unsubscribe) {
    const env = serverEnv(context.env);
    const token = await generateUnsubscribeToken(
      env.BETTER_AUTH_SECRET,
      options.unsubscribe.userId,
      options.unsubscribe.type,
    );
    const unsubscribeUrl = `https://${env.DOMAIN}/unsubscribe?userId=${options.unsubscribe.userId}&type=${options.unsubscribe.type}&token=${token}`;
    headers = {
      ...headers,
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
    };
    html = `${html}<div style="padding-top:20px;border-top:1px solid #f9f9f9;margin-top:20px;"><p style="font-size:12px;color:#999;margin:0;">${m.email_comment_reply_unsubscribe_hint({}, { locale: env.LOCALE })}<a href="${unsubscribeUrl}" style="color:#999;text-decoration:underline;margin-left:4px;">${m.email_comment_reply_unsubscribe_action({}, { locale: env.LOCALE })}</a></p></div>`;
  }

  try {
    const security = resolveTransportSecurity(email.port);

    await WorkerMailer.send(
      {
        host: email.host,
        port: email.port,
        authType: getSmtpAuthTypes(),
        credentials: {
          username: email.username,
          password: email.password,
        },
        ...security,
      },
      {
        from: {
          name: email.senderName,
          email: email.senderAddress,
        },
        to: options.to,
        subject: options.subject,
        html,
        headers,
      },
    );
  } catch (error) {
    const locale = serverEnv(context.env).LOCALE;
    const errorMessage = resolveEmailErrorMessage(error, locale);
    console.error(
      JSON.stringify({
        event: "email_send_failed",
        host: email.host,
        port: email.port,
        reason: resolveEmailFailureReason(error),
      }),
    );
    return err({
      reason: "SEND_FAILED",
      message: errorMessage,
    });
  }

  return ok({ success: true });
}

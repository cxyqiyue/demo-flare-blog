import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dependencies = vi.hoisted(() => ({
  send: vi.fn(),
  getSystemConfig: vi.fn(),
  isUnsubscribed: vi.fn(),
  db: {},
}));

vi.mock("worker-mailer", () => ({
  WorkerMailer: { send: dependencies.send },
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: dependencies.getSystemConfig,
}));
vi.mock("@/features/email/data/email.data", () => ({
  isUnsubscribed: dependencies.isUnsubscribed,
}));
vi.mock("@/lib/db", () => ({ getDb: () => dependencies.db }));

import { handleEmailMessage } from "@/features/email/api/email.consumer";
import { sendEmail, testEmailConnection } from "./email.service";
import { createEmailMessageFromNotification } from "./email-message.mapper";

const recipient = "private-recipient@example.com";
const userId = "private-user-id";
const subject = "Private message subject";
const body = "<p>Private message body</p>";
const email = {
  host: "smtp.example.com",
  port: 587,
  username: "private-smtp-user@example.com",
  password: "private-smtp-password",
  senderAddress: "private-sender@example.com",
  senderName: "Test Sender",
};
const env = {
  BETTER_AUTH_SECRET: "private-auth-secret",
  BETTER_AUTH_URL: "https://blog.example.com",
  ADMIN_EMAIL: "private-admin@example.com",
  LOCALE: "en",
  GITHUB_CLIENT_ID: "test-client-id",
  GITHUB_CLIENT_SECRET: "test-client-secret",
  DOMAIN: "blog.example.com",
  ENVIRONMENT: "prod",
} as unknown as Env;
const context = {
  db: dependencies.db,
  env,
  executionCtx: { waitUntil: vi.fn() },
} as unknown as Parameters<typeof sendEmail>[0];
const options = {
  to: recipient,
  subject,
  html: body,
  unsubscribe: { userId, type: "reply_notification" as const },
  replyNotificationAccess: { kind: "non_post" as const },
};

function productionLogs() {
  return JSON.stringify({
    log: vi.mocked(console.log).mock.calls,
    warn: vi.mocked(console.warn).mock.calls,
    error: vi.mocked(console.error).mock.calls,
  });
}

function expectPrivateValuesOmitted() {
  const logs = productionLogs();
  for (const value of [
    recipient,
    userId,
    subject,
    body,
    email.username,
    email.password,
    email.senderAddress,
    env.ADMIN_EMAIL,
    env.BETTER_AUTH_SECRET,
  ]) {
    expect(logs).not.toContain(value);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  dependencies.getSystemConfig.mockResolvedValue({ email });
  dependencies.isUnsubscribed.mockResolvedValue(false);
  dependencies.send.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("email unsubscribe headers", () => {
  it.each([
    "comment.reply_to_admin_published",
    "comment.reply_to_user_published",
  ] as const)("keeps the normal unsubscribe link for %s", (type) => {
    const unsubscribeUrl = `https://blog.example.com/unsubscribe?userId=${userId}&type=reply_notification&token=test-token`;
    const message = createEmailMessageFromNotification(
      {
        type,
        data: {
          to: recipient,
          postTitle: "Test Post",
          replierName: "Test Replier",
          replyPreview: "Test reply",
          commentUrl: "https://blog.example.com/moments?momentId=1",
          unsubscribeUrl,
          replyNotificationAccess: { kind: "non_post" },
        },
      },
      "en",
    );

    expect(message.headers).toEqual({
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
    });
    expect(message.html).toContain(
      `href="${unsubscribeUrl.replaceAll("&", "&amp;")}"`,
    );
    expect(message.unsubscribe).toEqual(options.unsubscribe);
  });

  it("passes a normal unsubscribe URL and footer to the mailer without a One-Click declaration", async () => {
    const headers = { "X-Correlation": "test-local" };
    const result = await sendEmail(context, { ...options, headers });

    expect(result.error).toBeNull();
    expect(dependencies.send).toHaveBeenCalledOnce();
    const [transport, message] = dependencies.send.mock.calls[0];
    expect(transport).toMatchObject({
      host: email.host,
      port: email.port,
      secure: false,
      startTls: true,
    });
    expect(message).toMatchObject({ to: recipient, subject });
    expect(message.headers["X-Correlation"]).toBe("test-local");
    expect(message.headers).not.toHaveProperty("List-Unsubscribe-Post");
    const unsubscribeUrl = new URL(
      message.headers["List-Unsubscribe"].slice(1, -1),
    );
    expect(unsubscribeUrl.pathname).toBe("/unsubscribe");
    expect(unsubscribeUrl.searchParams.get("userId")).toBe(userId);
    expect(unsubscribeUrl.searchParams.get("type")).toBe("reply_notification");
    expect(unsubscribeUrl.searchParams.get("token")).toBeTruthy();
    expect(message.html).toContain(body);
    expect(message.html).toContain(`href="${unsubscribeUrl.href}"`);
    expect(headers).toEqual({ "X-Correlation": "test-local" });
    expectPrivateValuesOmitted();
  });
});

describe("production email diagnostics", () => {
  it("logs an unsubscribed skip without recipient identity", async () => {
    dependencies.isUnsubscribed.mockResolvedValue(true);

    const result = await sendEmail(context, options);

    expect(result.error).toBeNull();
    expect(dependencies.send).not.toHaveBeenCalled();
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toEqual({
      event: "email_skipped",
      reason: "user_unsubscribed",
      type: "reply_notification",
    });
    expectPrivateValuesOmitted();
  });

  it("logs disabled service diagnostics without recipient identity", async () => {
    dependencies.getSystemConfig.mockResolvedValue({});

    await expect(
      handleEmailMessage(context, {
        version: 1,
        purpose: "authentication",
        to: recipient,
        subject,
        html: body,
      }),
    ).resolves.toBeUndefined();

    expect(dependencies.send).not.toHaveBeenCalled();
    expect(JSON.parse(vi.mocked(console.warn).mock.calls[0][0])).toEqual({
      event: "email_skipped",
      reason: "email_disabled",
    });
    expectPrivateValuesOmitted();
  });

  it.each([
    ["Failed to connect to SMTP server", "connect_failed"],
    ["Failed to start TLS", "tls_failed"],
    ["Invalid login", "auth_failed"],
    ["Failed to EHLO", "ehlo_failed"],
    ["SDK rejected recipient", "send_failed"],
  ])("retains a bounded failure reason for %s", async (message, reason) => {
    const sensitiveError = new Error(
      `${message}: ${recipient}; ${userId}; ${subject}; ${body}; ${email.username}; ${email.password}`,
    );
    dependencies.send.mockRejectedValue(sensitiveError);

    const result = await sendEmail(context, options);

    expect(result.error?.reason).toBe("SEND_FAILED");
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toEqual({
      event: "email_send_failed",
      host: email.host,
      port: email.port,
      reason,
    });
    expectPrivateValuesOmitted();
  });

  it("does not propagate SDK error text into the consumer's queue error", async () => {
    dependencies.send.mockRejectedValue(
      new Error(`SDK failed: ${recipient}; ${subject}; ${body}`),
    );

    await expect(
      handleEmailMessage(context, {
        version: 1,
        purpose: "authentication",
        to: recipient,
        subject,
        html: body,
      }),
    ).rejects.toThrow(/^邮件发送失败 \(SEND_FAILED\)$/);

    expectPrivateValuesOmitted();
  });

  it("omits SMTP identities and arbitrary error text from connection-test logs", async () => {
    dependencies.send.mockRejectedValue(
      new Error(
        `SDK failed: ${recipient}; ${subject}; ${email.username}; ${email.senderAddress}; ${email.password}`,
      ),
    );

    const result = await testEmailConnection(context, email);

    expect(result.error?.reason).toBe("SEND_FAILED");
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toEqual({
      event: "email_test_connection_failed",
      host: email.host,
      port: email.port,
      reason: "send_failed",
    });
    expectPrivateValuesOmitted();
  });

  it("keeps the existing local preview only outside production", async () => {
    const devContext = {
      ...context,
      env: { ...env, ENVIRONMENT: "dev" },
    } as Parameters<typeof sendEmail>[0];

    await sendEmail(devContext, options);

    expect(dependencies.send).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining(`${recipient} 的邮件：${subject}:\n${body}`),
    );
  });
});

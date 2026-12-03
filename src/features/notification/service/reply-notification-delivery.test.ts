import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationEvent } from "@/features/notification/notification.schema";
import type { EmailMessage, WebhookMessage } from "@/lib/queue/queue.schema";

const probe = vi.hoisted(() => ({
  db: {},
  post: {
    id: 7,
    authorId: "owner",
    visibility: "public" as "public" | "private" | "password",
    passwordHash: null as string | null,
  },
  recipient: { id: "reader", email: "reader@example.com", role: null },
  gate: vi.fn(),
  account: vi.fn(),
  sendEmail: vi.fn(),
  queue: vi.fn(async (_message: EmailMessage | WebhookMessage) => {}),
  fetch: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getDb: () => probe.db }));
vi.mock("@/features/posts/data/posts.data", () => ({
  findPostGateById: probe.gate,
}));
vi.mock("@/features/users/data/users.data", () => ({
  getUserById: probe.account,
}));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: probe.sendEmail,
}));
vi.mock("@/lib/env/server.env", () => ({
  serverEnv: () => ({ LOCALE: "en", ADMIN_EMAIL: "root@example.com" }),
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: async () => ({
    notification: {
      webhooks: [
        {
          id: "reply-webhook",
          enabled: true,
          type: "generic",
          url: "https://webhook.example.com/reply",
          secret: "fixture-webhook-secret",
          events: ["comment.reply_to_admin_published"],
        },
      ],
    },
  }),
}));

import { handleEmailMessage } from "@/features/email/api/email.consumer";
import { publishNotificationEvent } from "@/features/notification/service/notification.publisher";
import { handleWebhookMessage } from "@/features/webhook/api/webhook.consumer";

const context = {
  db: probe.db,
  env: {
    ADMIN_EMAIL: "root@example.com",
    QUEUE: { send: probe.queue },
  },
  executionCtx: { waitUntil: vi.fn() },
} as unknown as DbContext & { executionCtx: ExecutionContext };
const access = { kind: "post", postId: 7, recipientUserId: "reader" } as const;

function replyEvent(): Extract<
  NotificationEvent,
  { type: "comment.reply_to_admin_published" }
> {
  return {
    type: "comment.reply_to_admin_published",
    data: {
      to: "reader@example.com",
      postTitle: "Reply target",
      replierName: "Replier",
      replyPreview: "Reply body",
      commentUrl: "https://blog.example.com/post/target#comment-20",
      unsubscribeUrl:
        "https://blog.example.com/unsubscribe?userId=reader&type=reply_notification&token=fixture",
      replyNotificationAccess: access,
    },
  };
}

function queuedEmail() {
  const message = probe.queue.mock.calls
    .map(([message]) => message)
    .find((message) => message.type === "EMAIL");
  if (!message || message.type !== "EMAIL") throw new Error("Email not queued");
  return message.data;
}

function queuedWebhook() {
  const message = probe.queue.mock.calls
    .map(([message]) => message)
    .find((message) => message.type === "WEBHOOK");
  if (!message || message.type !== "WEBHOOK")
    throw new Error("Webhook not queued");
  return message.data;
}

beforeEach(() => {
  vi.resetAllMocks();
  probe.post = {
    id: 7,
    authorId: "owner",
    visibility: "public",
    passwordHash: null,
  };
  probe.recipient = { id: "reader", email: "reader@example.com", role: null };
  probe.gate.mockImplementation(async (_db, id) =>
    id === probe.post.id ? probe.post : null,
  );
  probe.account.mockImplementation(async (_db, id) =>
    id === probe.recipient.id ? probe.recipient : null,
  );
  probe.sendEmail.mockResolvedValue({ error: null });
  probe.fetch.mockImplementation(
    async () => new Response(null, { status: 200 }),
  );
  vi.stubGlobal("fetch", probe.fetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("reply notification delivery boundaries", () => {
  it.each([
    "comment.reply_to_admin_published",
    "comment.reply_to_user_published",
  ] as const)("preserves Post access metadata through the %s email mapper", async (type) => {
    await publishNotificationEvent(context, { ...replyEvent(), type });
    expect(queuedEmail().replyNotificationAccess).toEqual(access);
  });

  it("keeps public email and generic webhook delivery working", async () => {
    await publishNotificationEvent(context, replyEvent());
    await handleEmailMessage(context, queuedEmail());
    await handleWebhookMessage(context, queuedWebhook(), "public-reply");
    expect(probe.sendEmail).toHaveBeenCalledOnce();
    expect(probe.fetch).toHaveBeenCalledOnce();
  });

  it("rechecks both queued channels after public access is revoked", async () => {
    await publishNotificationEvent(context, replyEvent());
    const email = queuedEmail();
    const webhook = queuedWebhook();
    probe.post.visibility = "private";
    await handleEmailMessage(context, email);
    await handleWebhookMessage(context, webhook, "revoked-reply");
    expect(probe.sendEmail).not.toHaveBeenCalled();
    expect(probe.fetch).not.toHaveBeenCalled();
    expect(probe.gate).toHaveBeenCalledWith(probe.db, access.postId);
    expect(probe.account).toHaveBeenCalledWith(
      probe.db,
      access.recipientUserId,
    );
  });

  it("delivers an owner's private reply only to their authorized email", async () => {
    probe.post.visibility = "private";
    probe.post.authorId = "reader";
    await publishNotificationEvent(context, replyEvent());
    expect(probe.queue).toHaveBeenCalledOnce();
    await handleEmailMessage(context, queuedEmail());
    expect(probe.sendEmail).toHaveBeenCalledOnce();
    expect(probe.fetch).not.toHaveBeenCalled();
  });

  it("drops a queued email when the account email changes", async () => {
    await publishNotificationEvent(context, replyEvent());
    const email = queuedEmail();
    probe.recipient.email = "changed@example.com";
    await handleEmailMessage(context, email);
    expect(probe.sendEmail).not.toHaveBeenCalled();
  });

  it("drops legacy replies with missing access metadata in both consumers", async () => {
    const event = replyEvent();
    delete event.data.replyNotificationAccess;
    await publishNotificationEvent(context, event);
    expect(probe.queue).toHaveBeenCalledOnce();
    await handleEmailMessage(context, queuedEmail());
    await handleWebhookMessage(
      context,
      {
        endpointId: "legacy-webhook",
        url: "https://webhook.example.com/reply",
        type: "generic",
        event,
      },
      "legacy-reply",
    );
    expect(probe.sendEmail).not.toHaveBeenCalled();
    expect(probe.fetch).not.toHaveBeenCalled();
  });

  it("preserves non-Post reply delivery without a Post lookup", async () => {
    const event = replyEvent();
    event.data.replyNotificationAccess = { kind: "non_post" };
    event.data.commentUrl = "https://blog.example.com/about#comment-20";
    await publishNotificationEvent(context, event);
    await handleEmailMessage(context, queuedEmail());
    await handleWebhookMessage(context, queuedWebhook(), "about-reply");
    expect(probe.sendEmail).toHaveBeenCalledOnce();
    expect(probe.fetch).toHaveBeenCalledOnce();
    expect(probe.gate).not.toHaveBeenCalled();
  });

  it.each([
    "email",
    "webhook",
  ] as const)("retries %s access failures without leaking raw errors", async (channel) => {
    await publishNotificationEvent(context, replyEvent());
    probe.gate.mockRejectedValueOnce(
      new Error("reader@example.com private database details"),
    );
    const delivery =
      channel === "email"
        ? handleEmailMessage(context, queuedEmail())
        : handleWebhookMessage(context, queuedWebhook(), "failed-access-check");
    await expect(delivery).rejects.toThrow(
      /^Reply notification access check failed$/,
    );
    expect(probe.sendEmail).not.toHaveBeenCalled();
    expect(probe.fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain(
      "reader@example.com",
    );
  });
});

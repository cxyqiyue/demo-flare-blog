import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONFIG,
  type SystemConfig,
} from "@/features/config/config.schema";
import * as ConfigRepo from "@/features/config/data/config.data";
import { handleEmailMessage } from "@/features/email/api/email.consumer";
import type { NotificationEvent } from "@/features/notification/notification.schema";
import { publishNotificationEvent } from "@/features/notification/service/notification.publisher";
import { handleWebhookMessage } from "@/features/webhook/api/webhook.consumer";
import { CommentsTable, PostsTable, user } from "@/lib/db/schema";
import type {
  EmailMessage,
  QueueMessage,
  WebhookMessage,
} from "@/lib/queue/queue.schema";
import { createNodeD1 } from "../../../../tests/node-d1";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: mail.send,
}));

let storage: ReturnType<typeof createNodeD1>;
let context: DbContext & { executionCtx: ExecutionContext };
let config: SystemConfig;
const queue = vi.fn(async (_message: QueueMessage) => {});
const fetcher = vi.fn(async () => new Response(null, { status: 200 }));
const document = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const access = { kind: "post", postId: 7, recipientUserId: "reader" } as const;

function replyEvent(
  type:
    | "comment.reply_to_admin_published"
    | "comment.reply_to_user_published" = "comment.reply_to_admin_published",
): NotificationEvent {
  return {
    type,
    data: {
      commentId: 20,
      to: "reader@example.com",
      postTitle: "Reply target",
      replierName: "Replier",
      replyPreview: "Reply body",
      commentUrl: "https://example.com/post/target#comment-20",
      unsubscribeUrl:
        "https://example.com/unsubscribe?userId=reader&type=reply_notification&token=fixture",
      replyNotificationAccess: access,
    },
  };
}
function queuedEmail(): EmailMessage["data"] {
  const message = queue.mock.calls
    .map(([message]) => message)
    .find((message) => message.type === "EMAIL");
  if (message?.type !== "EMAIL") throw new Error("Email not queued");
  return message.data;
}
function queuedWebhook(): WebhookMessage["data"] {
  const message = queue.mock.calls
    .map(([message]) => message)
    .find((message) => message.type === "WEBHOOK");
  if (message?.type !== "WEBHOOK") throw new Error("Webhook not queued");
  return message.data;
}
async function deliverBoth() {
  await handleEmailMessage(context, queuedEmail());
  await handleWebhookMessage(context, queuedWebhook(), "message-id");
}

beforeEach(async () => {
  vi.clearAllMocks();
  storage = createNodeD1();
  context = {
    db: storage.db,
    env: {
      DB: storage.binding,
      DOMAIN: "example.com",
      LOCALE: "en",
      BETTER_AUTH_SECRET: "test-secret-test-secret",
      BETTER_AUTH_URL: "https://example.com",
      ADMIN_EMAIL: "root@example.com",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      QUEUE: { send: queue },
    } as unknown as Env,
    executionCtx: { waitUntil: vi.fn() } as unknown as ExecutionContext,
  };
  await storage.db.insert(user).values([
    { id: "owner", name: "Owner", email: "owner@example.com", role: "admin" },
    { id: "reader", name: "Reader", email: "reader@example.com" },
  ]);
  await storage.db.insert(PostsTable).values({
    id: 7,
    authorId: "owner",
    title: "Reply target",
    slug: "target",
    status: "published",
    publishedAt: new Date("2020-01-01"),
    publicationGeneration: 4,
    publicContentJson: document("Public body"),
    contentJson: document("Private draft body"),
  });
  await storage.db.insert(CommentsTable).values({
    id: 10,
    postId: 7,
    userId: "reader",
    status: "published",
    content: document("Root body"),
  });
  await storage.db.insert(CommentsTable).values({
    id: 20,
    postId: 7,
    rootId: 10,
    replyToCommentId: 10,
    userId: "owner",
    status: "published",
    content: document("Reply body"),
  });
  config = {
    ...DEFAULT_CONFIG,
    notification: {
      admin: { channels: { email: true, webhook: true } },
      user: { emailEnabled: true },
      webhooks: [
        {
          id: "endpoint",
          name: "Fixture endpoint",
          enabled: true,
          type: "generic",
          url: "https://hooks.example.com/events",
          secret: "fixture-secret",
          events: [
            "comment.reply_to_admin_published",
            "comment.admin_root_created",
            "comment.admin_pending_review",
            "comment.admin_blocked",
          ],
        },
      ],
    },
  };
  await ConfigRepo.upsertSystemConfig(storage.db, config);
  mail.send.mockResolvedValue({ error: null });
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("comment notification revocation with current D1 state", () => {
  it("keeps frozen public metadata in queued replies while the draft changes", async () => {
    await storage.db.update(PostsTable).set({
      title: "Secret draft title", slug: "secret-draft-url", summary: "Secret draft summary",
      publicSlug: "target",
      publicSnapshotJson: {
        version: 1, title: "Reply target", summary: null, slug: "target",
        readTimeInMinutes: 1, publishedAt: 1577836800, updatedAt: 1577836800,
        contentJson: document("Public body"), category: null, tags: [],
        provenance: { metadata: "publication", body: "publication" },
      },
    }).where(eq(PostsTable.id, 7));
    await publishNotificationEvent(context, replyEvent());
    expect(queue).toHaveBeenCalledTimes(2);
    expect(queuedEmail().html).toContain("Reply target");
    expect(queuedEmail().html).not.toContain("Secret draft");
    await storage.db.update(PostsTable).set({
      title: "A later private draft title", slug: "another-draft-url",
      publishedAt: new Date("2099-01-01"),
    }).where(eq(PostsTable.id, 7));
    await deliverBoth();
    expect(mail.send).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    await storage.db.update(PostsTable).set({ visibility: "private" }).where(eq(PostsTable.id, 7));
    mail.send.mockClear(); fetcher.mockClear();
    await handleEmailMessage(context, queuedEmail());
    await handleWebhookMessage(context, queuedWebhook(), "revoked");
    expect(mail.send).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    "comment.reply_to_admin_published",
    "comment.reply_to_user_published",
  ] as const)("keeps %s email metadata and normal delivery", async (type) => {
    await publishNotificationEvent(context, replyEvent(type));
    expect(queuedEmail()).toMatchObject({
      version: 1,
      purpose: "notification",
      replyNotificationAccess: access,
    });
    await handleEmailMessage(context, queuedEmail());
    expect(mail.send).toHaveBeenCalledOnce();
  });
  it("delivers public replies to email and the configured webhook", async () => {
    await publishNotificationEvent(context, replyEvent());
    await deliverBoth();
    expect(mail.send).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([
    { visibility: "private" as const },
    { visibility: "password" as const, passwordHash: "rotated" },
    { status: "draft" as const },
    { publicationGeneration: 5 },
    { publicContentJson: document("Replacement snapshot") },
    { publicContentJson: null },
    { publishedAt: new Date("2099-01-01") },
  ])("drops both queued channels after target revocation %j", async (change) => {
    await publishNotificationEvent(context, replyEvent());
    await storage.db.update(PostsTable).set(change).where(eq(PostsTable.id, 7));
    await deliverBoth();
    expect(mail.send).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    10, 20,
  ])("drops both channels if comment %s is removed", async (id) => {
    await publishNotificationEvent(context, replyEvent());
    await storage.db
      .update(CommentsTable)
      .set({ status: "deleted" })
      .where(eq(CommentsTable.id, id));
    await deliverBoth();
    expect(mail.send).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("binds replies to the actual parent identity and thread", async () => {
    await publishNotificationEvent(context, replyEvent());
    await storage.db
      .update(CommentsTable)
      .set({ userId: "owner" })
      .where(eq(CommentsTable.id, 10));
    await deliverBoth();
    expect(mail.send).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { email: "changed@example.com" },
    { banned: true },
    { banExpires: new Date("2099-01-01") },
  ])("revokes a queued email after recipient change %j", async (change) => {
    await publishNotificationEvent(context, replyEvent());
    await storage.db.update(user).set(change).where(eq(user.id, "reader"));
    await handleEmailMessage(context, queuedEmail());
    expect(mail.send).not.toHaveBeenCalled();
  });
  it("does not give a regular admin private reply access", async () => {
    await publishNotificationEvent(context, replyEvent());
    await storage.db
      .update(user)
      .set({ role: "admin" })
      .where(eq(user.id, "reader"));
    await storage.db
      .update(PostsTable)
      .set({ visibility: "private" })
      .where(eq(PostsTable.id, 7));
    await deliverBoth();
    expect(mail.send).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("discards legacy and unbound v1 notification mail", async () => {
    await publishNotificationEvent(context, replyEvent());
    const data = queuedEmail();
    const { version: _version, purpose: _purpose, ...legacy } = data;
    await handleEmailMessage(context, legacy);
    const event = replyEvent();
    await handleEmailMessage(context, { ...data, notificationEvent: event });
    await handleEmailMessage(context, { ...data, purpose: "authentication" });
    expect(mail.send).not.toHaveBeenCalled();
  });
  it("allows a private reply to its current owner without a public webhook", async () => {
    await storage.db
      .update(PostsTable)
      .set({ visibility: "private", authorId: "reader" })
      .where(eq(PostsTable.id, 7));
    await publishNotificationEvent(context, replyEvent());
    expect(queue).toHaveBeenCalledOnce();
    await handleEmailMessage(context, queuedEmail());
    expect(mail.send).toHaveBeenCalledOnce();
  });
  it.each([
    "comment.admin_root_created",
    "comment.admin_pending_review",
    "comment.admin_blocked",
  ] as const)("guards %s using the actual comment and current Post", async (type) => {
    await storage.db
      .update(CommentsTable)
      .set({
        status:
          type === "comment.admin_pending_review"
            ? "pending"
            : type === "comment.admin_blocked"
              ? "blocked"
              : "published",
      })
      .where(eq(CommentsTable.id, 10));
    const common = {
      commentId: 10,
      to: "root@example.com",
      postTitle: "Reply target",
      commenterName: "Reader",
      commentPreview: "Root body",
    };
    await publishNotificationEvent(
      context,
      type === "comment.admin_root_created"
        ? {
            type,
            data: {
              ...common,
              commentUrl: "https://example.com/post/target#comment-10",
            },
          }
        : {
            type,
            data: {
              ...common,
              reviewUrl: "https://example.com/admin/comments",
            },
          },
    );
    await storage.db
      .update(PostsTable)
      .set({ visibility: "private" })
      .where(eq(PostsTable.id, 7));
    await deliverBoth();
    // The configured super-admin can still read the Post; external endpoints cannot.
    expect(mail.send).toHaveBeenCalledOnce();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects missing comment metadata and a fabricated reply recipient", async () => {
    const event = replyEvent();
    if (!("replyNotificationAccess" in event.data))
      throw new Error("expected reply");
    event.data.replyNotificationAccess = {
      ...access,
      recipientUserId: "owner",
    };
    await publishNotificationEvent(context, event);
    expect(queue).not.toHaveBeenCalled();
    event.data.commentId = undefined;
    await publishNotificationEvent(context, event);
    expect(queue).not.toHaveBeenCalled();
  });
  it.each([
    "email",
    "webhook",
  ] as const)("retries %s D1 failures with a bounded error", async (channel) => {
    await publishNotificationEvent(context, replyEvent());
    vi.spyOn(ConfigRepo, "getSystemConfig").mockRejectedValueOnce(
      new Error("reader@example.com secret database detail"),
    );
    await expect(
      channel === "email"
        ? handleEmailMessage(context, queuedEmail())
        : handleWebhookMessage(context, queuedWebhook(), "failed"),
    ).rejects.toThrow(
      channel === "email"
        ? /^Notification delivery access check failed$/
        : /^Webhook delivery access check failed$/,
    );
    expect(mail.send).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("webhook current configuration", () => {
  it.each([
    "disabled",
    "removed",
    "global",
    "event",
    "url",
    "secret",
    "type",
    "template",
    "botToken",
    "chatId",
  ])("discards an old job after %s changes", async (change) => {
    await publishNotificationEvent(context, replyEvent());
    const endpoint = config.notification?.webhooks?.[0];
    if (!endpoint || !config.notification?.admin?.channels)
      throw new Error("missing fixture");
    if (change === "disabled") endpoint.enabled = false;
    if (change === "removed") config.notification.webhooks = [];
    if (change === "global") config.notification.admin.channels.webhook = false;
    if (change === "event") endpoint.events = ["comment.admin_root_created"];
    if (change === "url") endpoint.url = "https://other.example.com/hook";
    if (change === "secret") endpoint.secret = "rotated-secret";
    if (change === "type") endpoint.type = "discord";
    if (change === "template") endpoint.template = "{{message}} changed";
    if (change === "botToken") endpoint.botToken = "rotated-token";
    if (change === "chatId") endpoint.chatId = "rotated-chat";
    await ConfigRepo.upsertSystemConfig(storage.db, config);
    await handleWebhookMessage(context, queuedWebhook(), "old");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleQueueBatch } from "./queue.handler";
import { emailMessageSchema } from "./queue.schema";

const consumers = vi.hoisted(() => ({
  email: vi.fn(),
  webhook: vi.fn(),
  pageview: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("@/features/email/api/email.consumer", () => ({
  handleEmailMessage: consumers.email,
}));
vi.mock("@/features/webhook/api/webhook.consumer", () => ({
  handleWebhookMessage: consumers.webhook,
}));
vi.mock("@/features/pageview/api/pageview.consumer", () => ({
  handlePageviewMessages: consumers.pageview,
}));
vi.mock("@/features/posts/api/post-auto-snapshot.consumer", () => ({
  handlePostAutoSnapshotMessage: consumers.snapshot,
}));
const rendered = {
  to: "private@example.com",
  subject: "Private subject",
  html: "<p>Private body</p>",
};
const target = {
  kind: "post",
  postId: 1,
  publicationGeneration: 2,
  contentHash: "snapshot-hash",
};
function message(data: unknown) {
  return {
    id: "queue-id",
    attempts: 1,
    body: { type: "EMAIL", data },
    ack: vi.fn(),
    retry: vi.fn(),
  };
}
async function consume(data: unknown) {
  const queued = message(data);
  await handleQueueBatch(
    { messages: [queued] } as unknown as MessageBatch,
    {} as Env,
    {} as ExecutionContext,
  );
  return queued;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("EMAIL envelope v1 migration", () => {
  it.each([
    "authentication",
    "announcement",
    "system",
  ])("accepts explicitly marked %s mail", async (purpose) => {
    const queued = await consume({ ...rendered, version: 1, purpose });
    expect(consumers.email).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ...rendered,
        version: 1,
        purpose,
        idempotencyKey: "queue-id",
      }),
    );
    expect(queued.ack).toHaveBeenCalledOnce();
    expect(queued.retry).not.toHaveBeenCalled();
  });
  it.each([
    rendered,
    { ...rendered, purpose: "authentication" },
    { ...rendered, version: 1 },
    { ...rendered, version: 0, purpose: "authentication" },
    { ...rendered, version: 1, purpose: "notification" },
    { ...rendered, version: 1, purpose: "subscription" },
  ])("discards unmarked or unbound rendered mail exactly once", async (data) => {
    const queued = await consume(data);
    expect(consumers.email).not.toHaveBeenCalled();
    expect(queued.ack).toHaveBeenCalledOnce();
    expect(queued.retry).not.toHaveBeenCalled();
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logs).toContain("invalid_or_legacy_envelope");
    expect(logs).not.toContain(rendered.to);
    expect(logs).not.toContain(rendered.subject);
    expect(logs).not.toContain(rendered.html);
  });
  it("requires subscription recipient and a versioned public target", () => {
    const valid = {
      type: "EMAIL",
      data: {
        ...rendered,
        version: 1,
        purpose: "subscription",
        subscriptionAccess: { recipientUserId: "reader", target },
      },
    };
    expect(emailMessageSchema.safeParse(valid).success).toBe(true);
    expect(
      emailMessageSchema.safeParse({
        ...valid,
        data: { ...valid.data, subscriptionAccess: { target } },
      }).success,
    ).toBe(false);
    expect(
      emailMessageSchema.safeParse({
        ...valid,
        data: {
          ...valid.data,
          subscriptionAccess: {
            recipientUserId: "reader",
            target: { kind: "post", postId: 1 },
          },
        },
      }).success,
    ).toBe(false);
    expect(
      emailMessageSchema.safeParse({
        ...valid,
        data: { ...valid.data, purpose: "authentication" },
      }).success,
    ).toBe(false);
  });
  it.each([
    "comment.reply_to_admin_published",
    "comment.reply_to_user_published",
  ])("rejects %s without a bound reply recipient", async (type) => {
    const notificationEvent = {
      type,
      data: {
        to: rendered.to,
        postTitle: "Target",
        commentId: 10,
        commentDeliveryAccess: {
          commentId: 10,
          commentHash: "comment-hash",
          target,
        },
        replierName: "Writer",
        replyPreview: "Reply",
        commentUrl: "https://example.com/post#comment-10",
        unsubscribeUrl: "https://example.com/unsubscribe",
      },
    };
    const queued = await consume({
      ...rendered,
      version: 1,
      purpose: "notification",
      notificationEvent,
    });
    expect(consumers.email).not.toHaveBeenCalled();
    expect(queued.ack).toHaveBeenCalledOnce();
    expect(queued.retry).not.toHaveBeenCalled();
    expect(
      emailMessageSchema.safeParse({
        type: "EMAIL",
        data: {
          ...rendered,
          version: 1,
          purpose: "notification",
          notificationEvent: {
            ...notificationEvent,
            data: {
              ...notificationEvent.data,
              replyNotificationAccess: { kind: "non_post" },
            },
          },
          replyNotificationAccess: { kind: "non_post" },
          unsubscribe: { type: "reply_notification", userId: "reader" },
        },
      }).success,
    ).toBe(false);
  });
  it("retries transient consumer errors without acknowledging the message", async () => {
    consumers.email.mockRejectedValueOnce(
      new Error("Notification delivery access check failed"),
    );
    const queued = await consume({
      ...rendered,
      version: 1,
      purpose: "authentication",
    });
    expect(queued.retry).toHaveBeenCalledOnce();
    expect(queued.ack).not.toHaveBeenCalled();
  });
});

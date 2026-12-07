import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  publish: vi.fn(async () => {}),
  canDeliver: vi.fn(async () => true),
  author: vi.fn(async (_db: unknown, id: number) => ({
    id: id === 10 ? "recipient" : "replier",
    email: id === 10 ? "recipient@example.com" : "replier@example.com",
    name: "Fixture user",
    role: null,
  })),
}));
vi.mock("@/features/comments/data/comments.data", () => ({
  getCommentAuthorWithEmail: probe.author,
}));
vi.mock("@/features/email/email.utils", () => ({
  generateUnsubscribeToken: async () => "fixture-token",
}));
vi.mock("@/features/notification/service/notification.publisher", () => ({
  publishNotificationEvent: probe.publish,
}));
vi.mock("@/features/notification/service/reply-notification-access", () => ({
  canDeliverReplyNotification: probe.canDeliver,
}));
vi.mock("@/features/posts/utils/content", () => ({
  convertToPlainText: () => "Fixture reply",
}));
vi.mock("@/lib/env/server.env", () => ({
  serverEnv: () => ({ DOMAIN: "example.com", BETTER_AUTH_SECRET: "fixture" }),
}));

import { sendReplyNotification } from "./helpers";

const context = {
  db: {},
  env: {},
  executionCtx: {},
} as unknown as DbContext & {
  executionCtx: ExecutionContext;
};
const comment = {
  id: 20,
  rootId: 10,
  replyToCommentId: 10,
  userId: "replier",
  content: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  probe.publish.mockResolvedValue();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("reply notification navigation and logging", () => {
  it.each([
    {
      target: { kind: "moment", momentId: 7, title: "Moment" } as const,
      path: "/moments?momentId=7&highlightCommentId=20&rootId=10#comment-20",
    },
    {
      target: {
        kind: "post",
        postId: 7,
        slug: "encoded title",
        title: "Post",
      } as const,
      path: "/post/encoded%20title?highlightCommentId=20&rootId=10#comment-20",
    },
    {
      target: { kind: "about", title: "About" } as const,
      path: "/about?highlightCommentId=20&rootId=10#comment-20",
    },
  ])("preserves target and thread navigation for $target.kind", async ({
    target,
    path,
  }) => {
    await sendReplyNotification(context, { comment, target });
    expect(probe.publish).toHaveBeenCalledWith(context, {
      type: "comment.reply_to_user_published",
      data: expect.objectContaining({
        to: "recipient@example.com",
        commentUrl: `https://example.com${path}`,
        unsubscribeUrl: expect.stringContaining("token=fixture-token"),
        replyNotificationAccess:
          target.kind === "post"
            ? {
                kind: "post",
                postId: target.postId,
                recipientUserId: "recipient",
              }
            : { kind: "non_post", recipientUserId: "recipient" },
      }),
    });
    expect(console.log).toHaveBeenCalledWith(
      JSON.stringify({ message: "reply notification queued", commentId: 20 }),
    );
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain(
      "@example.com",
    );
  });

  it("does not enqueue a reply when the current Post is unreadable", async () => {
    probe.canDeliver.mockResolvedValueOnce(false);

    await sendReplyNotification(context, {
      comment,
      target: { kind: "post", postId: 7, slug: "private-post", title: "Post" },
      retryOnFailure: true,
    });

    expect(probe.canDeliver).toHaveBeenCalledWith(
      context,
      { kind: "post", postId: 7, recipientUserId: "recipient" },
      "recipient@example.com",
    );
    expect(probe.publish).not.toHaveBeenCalled();
    expect(probe.author).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith(
      JSON.stringify({
        message: "reply notification skipped",
        reason: "target_not_readable",
      }),
    );
  });

  it("fails closed without exposing raw access-check errors", async () => {
    probe.canDeliver.mockRejectedValueOnce(
      new Error("recipient@example.com private access-check details"),
    );

    await sendReplyNotification(context, {
      comment,
      target: { kind: "post", postId: 7, slug: "private-post", title: "Post" },
    });

    expect(probe.publish).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      JSON.stringify({
        message: "reply notification skipped",
        reason: "access_check_failed",
      }),
    );
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "private access-check details",
    );
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "recipient@example.com",
    );
  });

  it("falls back to the comment id when a root id is absent", async () => {
    await sendReplyNotification(context, {
      comment: { ...comment, rootId: null },
      target: { kind: "moment", momentId: 7, title: "Moment" },
    });
    expect(probe.publish).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        data: expect.objectContaining({
          commentUrl:
            "https://example.com/moments?momentId=7&highlightCommentId=20&rootId=20#comment-20",
        }),
      }),
    );
  });

  it.each([
    { stage: "access", message: "Reply notification access check failed" },
    { stage: "queue", message: "Reply notification queue failed" },
  ])("retries a transient $stage failure in durable mode", async ({
    stage,
    message,
  }) => {
    const sensitive = "recipient@example.com fixture-token private payload";
    if (stage === "access")
      probe.canDeliver.mockRejectedValueOnce(new Error(sensitive));
    else probe.publish.mockRejectedValueOnce(new Error(sensitive));
    const params = {
      comment,
      target: { kind: "moment", momentId: 7, title: "Moment" } as const,
      retryOnFailure: true,
    };

    await expect(sendReplyNotification(context, params)).rejects.toThrow(
      message,
    );
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    for (const value of [
      "recipient@example.com",
      "fixture-token",
      "private payload",
    ])
      expect(logs).not.toContain(value);

    await expect(
      sendReplyNotification(context, params),
    ).resolves.toBeUndefined();
    expect(probe.publish).toHaveBeenCalledTimes(stage === "access" ? 1 : 2);
  });

  it("omits recipient and raw queue exceptions from failure diagnostics", async () => {
    probe.publish.mockRejectedValueOnce(
      new Error("recipient@example.com fixture-token private payload"),
    );
    await sendReplyNotification(context, {
      comment,
      target: { kind: "moment", momentId: 7, title: "Moment" },
    });
    expect(console.error).toHaveBeenCalledWith(
      JSON.stringify({
        message: "reply notification queue failed",
        commentId: 20,
        reason: "queue_failed",
      }),
    );
    const logs = JSON.stringify([
      ...vi.mocked(console.log).mock.calls,
      ...vi.mocked(console.error).mock.calls,
    ]);
    for (const sensitive of [
      "recipient@example.com",
      "fixture-token",
      "private payload",
    ])
      expect(logs).not.toContain(sensitive);
  });
});

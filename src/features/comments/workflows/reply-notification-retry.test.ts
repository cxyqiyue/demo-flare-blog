import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONFIG,
  type SystemConfig,
} from "@/features/config/config.schema";
import * as ConfigRepo from "@/features/config/data/config.data";
import * as ReplyAccess from "@/features/notification/service/reply-notification-access";
import { CommentsTable, MomentsTable, user } from "@/lib/db/schema";
import type { QueueMessage } from "@/lib/queue/queue.schema";
import { createNodeD1 } from "../../../../tests/node-d1";

vi.mock("cloudflare:workers", () => ({
  WorkflowEntrypoint: class {},
  env: {},
}));

import { CommentModerationWorkflow } from "./comment-moderation";

let storage: ReturnType<typeof createNodeD1>;
let env: Env;
let config: SystemConfig;
let accepted: QueueMessage[];
const queue = vi.fn<(message: QueueMessage) => Promise<void>>();
const document = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function durableRun() {
  const completed = new Map<string, unknown>();
  const executed = new Map<string, number>();
  const step = {
    do: (async (
      name: string,
      configOrCallback: unknown,
      maybeCallback?: unknown,
    ) => {
      if (completed.has(name)) return completed.get(name);
      const callback =
        typeof configOrCallback === "function"
          ? configOrCallback
          : maybeCallback;
      executed.set(name, (executed.get(name) ?? 0) + 1);
      const result = await (callback as () => Promise<unknown>)();
      completed.set(name, result);
      return result;
    }) as WorkflowStep["do"],
  } as WorkflowStep;
  const run = () =>
    CommentModerationWorkflow.prototype.run.call(
      { env, ctx: {} } as unknown as CommentModerationWorkflow,
      { payload: { commentId: 20 } } as WorkflowEvent<{ commentId: number }>,
      step,
    );
  return { run, executed };
}

beforeEach(async () => {
  storage = createNodeD1();
  accepted = [];
  queue.mockReset().mockImplementation(async (message) => {
    accepted.push(message);
  });
  env = {
    DB: storage.binding,
    QUEUE: { send: queue },
    DOMAIN: "example.com",
    LOCALE: "en",
    ENVIRONMENT: "dev",
    BETTER_AUTH_SECRET: "test-secret-test-secret",
    BETTER_AUTH_URL: "https://example.com",
    ADMIN_EMAIL: "root@example.com",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
  } as unknown as Env;
  await storage.db.insert(user).values([
    {
      id: "recipient",
      name: "Recipient",
      email: "recipient@example.com",
      role: "admin",
    },
    { id: "replier", name: "Replier", email: "replier@example.com" },
  ]);
  await storage.db
    .insert(MomentsTable)
    .values({ id: 7, authorUserId: "recipient" });
  await storage.db.insert(CommentsTable).values({
    id: 10,
    momentId: 7,
    userId: "recipient",
    content: document("Root"),
    status: "published",
  });
  await storage.db.insert(CommentsTable).values({
    id: 20,
    momentId: 7,
    rootId: 10,
    replyToCommentId: 10,
    userId: "replier",
    content: document("Reply"),
    status: "verifying",
  });
  config = {
    ...DEFAULT_CONFIG,
    notification: {
      admin: { channels: { email: true, webhook: false } },
      user: { emailEnabled: true },
      webhooks: [
        {
          id: "endpoint",
          name: "Fixture",
          type: "generic",
          enabled: true,
          url: "https://hooks.example.com/events",
          secret: "fixture-secret",
          events: ["comment.reply_to_admin_published"],
        },
      ],
    },
  };
  await ConfigRepo.upsertSystemConfig(storage.db, config);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("durable reply notification retries", () => {
  it.each([
    "access",
    "queue",
  ] as const)("retries a transient %s failure after the published status is durable", async (stage) => {
    if (stage === "access") {
      vi.spyOn(
        ReplyAccess,
        "canDeliverReplyNotification",
      ).mockRejectedValueOnce(new Error("private recipient/token details"));
    } else {
      queue.mockRejectedValueOnce(new Error("private recipient/token details"));
    }
    const workflow = durableRun();
    await expect(workflow.run()).rejects.toThrow(
      `Reply notification ${stage === "access" ? "access check" : "queue"} failed`,
    );
    expect(
      (
        await storage.db
          .select()
          .from(CommentsTable)
          .where(eq(CommentsTable.id, 20))
      )[0]?.status,
    ).toBe("published");
    expect(accepted).toHaveLength(0);
    await workflow.run();
    expect(accepted.map((message) => message.type)).toEqual(["EMAIL"]);
    expect(workflow.executed.get("update comment status")).toBe(1);
    expect(workflow.executed.get("send reply notification")).toBe(2);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "private recipient/token details",
    );
  });

  it("finishes a retry without delivery when the current reply was deleted", async () => {
    queue.mockRejectedValueOnce(new Error("queue unavailable"));
    const workflow = durableRun();
    await expect(workflow.run()).rejects.toThrow(
      "Reply notification queue failed",
    );
    await storage.db
      .update(CommentsTable)
      .set({ status: "deleted" })
      .where(eq(CommentsTable.id, 20));
    await workflow.run();
    expect(accepted).toHaveLength(0);
    expect(workflow.executed.get("send reply notification")).toBe(2);
  });

  it("retains at-least-once fanout when email was accepted before webhook failed", async () => {
    config.notification = {
      ...config.notification,
      admin: { channels: { email: true, webhook: true } },
    };
    await ConfigRepo.upsertSystemConfig(storage.db, config);
    let failWebhook = true;
    queue.mockImplementation(async (message) => {
      if (message.type === "WEBHOOK" && failWebhook) {
        failWebhook = false;
        throw new Error("webhook queue unavailable");
      }
      accepted.push(message);
    });
    const workflow = durableRun();
    await expect(workflow.run()).rejects.toThrow(
      "Reply notification queue failed",
    );
    // Promise.all may reject before a sibling finishes accepting its email.
    await vi.waitFor(() =>
      expect(
        accepted.filter((message) => message.type === "EMAIL"),
      ).toHaveLength(1),
    );
    await workflow.run();
    expect(accepted.filter((message) => message.type === "EMAIL")).toHaveLength(
      2,
    );
    expect(
      accepted.filter((message) => message.type === "WEBHOOK"),
    ).toHaveLength(1);
  });
});

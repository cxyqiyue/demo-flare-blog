import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import * as ConfigRepo from "@/features/config/data/config.data";
import { handleEmailMessage } from "@/features/email/api/email.consumer";
import {
  notifySubscribersOfNewPost,
  notifySubscribersOfUpdatedMoment,
} from "@/features/subscription/service/subscription.service";
import {
  BlogSubscriptionsTable,
  MomentsTable,
  PostsTable,
  user,
} from "@/lib/db/schema";
import {
  emailMessageSchema,
  type QueueMessage,
} from "@/lib/queue/queue.schema";
import { createNodeD1 } from "../../../tests/node-d1";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: mail.send,
}));
let storage: ReturnType<typeof createNodeD1>;
let context: DbContext & { executionCtx: ExecutionContext };
const send = vi.fn(async (_message: QueueMessage) => {});
const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const post = {
  id: 1,
  title: "Published title",
  slug: "published",
  publicationGeneration: 2,
};
function message() {
  const queued = send.mock.calls[0]?.[0];
  if (queued?.type !== "EMAIL") throw new Error("missing email");
  return queued.data;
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
      BETTER_AUTH_SECRET: "test-secret",
      BETTER_AUTH_URL: "https://example.com",
      ADMIN_EMAIL: "admin@example.com",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      QUEUE: { send },
    } as unknown as Env,
    executionCtx: { waitUntil: vi.fn() } as unknown as ExecutionContext,
  };
  await storage.db
    .insert(user)
    .values({ id: "reader", name: "Reader", email: "reader@example.com" });
  await storage.db.insert(BlogSubscriptionsTable).values({ userId: "reader" });
  await storage.db.insert(PostsTable).values({
    ...post,
    status: "published",
    publishedAt: new Date("2020-01-01"),
    publicContentJson: doc("Public snapshot"),
    contentJson: doc("Secret draft"),
  });
  mail.send.mockResolvedValue({ error: null });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("subscription consume-time public snapshot and recipient", () => {
  it("notifies from the public snapshot after independent draft metadata changes", async () => {
    await storage.db.update(PostsTable).set({
      title: "Secret draft title", slug: "secret-draft-slug", summary: "Secret draft summary",
      publicSlug: "published",
      publicSnapshotJson: {
        version: 1, title: "Published title", summary: null, slug: "published",
        readTimeInMinutes: 1, publishedAt: 1577836800, updatedAt: 1577836800,
        contentJson: doc("Public snapshot"), category: null, tags: [],
        provenance: { metadata: "publication", body: "publication" },
      },
    }).where(eq(PostsTable.id, 1));
    await notifySubscribersOfNewPost(context, post);
    expect(send).toHaveBeenCalledOnce();
    expect(message().html).toContain("Published title");
    expect(message().html).not.toContain("Secret draft");
    expect(message().html).toContain("/post/published");
    await storage.db.update(PostsTable).set({ title: "Later draft", publishedAt: new Date("2099-01-01") }).where(eq(PostsTable.id, 1));
    await handleEmailMessage(context, message());
    expect(mail.send).toHaveBeenCalledOnce();
  });

  it("keeps a current subscription delivery working with v1 metadata", async () => {
    await notifySubscribersOfNewPost(context, post);
    expect(
      emailMessageSchema.safeParse({ type: "EMAIL", data: message() }).success,
    ).toBe(true);
    expect(message()).toMatchObject({
      version: 1,
      purpose: "subscription",
      subscriptionAccess: {
        recipientUserId: "reader",
        target: { kind: "post", publicationGeneration: 2 },
      },
    });
    expect(message().html).not.toContain("Secret draft");
    await handleEmailMessage(context, message());
    expect(mail.send).toHaveBeenCalledOnce();
  });
  it.each([
    { visibility: "private" as const },
    { visibility: "password" as const },
    { status: "draft" as const },
    { publicationGeneration: 3 },
    { publicContentJson: doc("Replacement") },
    { publicContentJson: null },
    { publishedAt: new Date("2099-01-01") },
  ])("discards queued subscription after content revocation %j", async (change) => {
    await notifySubscribersOfNewPost(context, post);
    await storage.db.update(PostsTable).set(change).where(eq(PostsTable.id, 1));
    await handleEmailMessage(context, message());
    expect(mail.send).not.toHaveBeenCalled();
  });
  it.each([
    { email: "changed@example.com" },
    { banned: true },
    { banExpires: new Date("2099-01-01") },
  ])("revokes queued mail after account change %j", async (change) => {
    await notifySubscribersOfNewPost(context, post);
    await storage.db.update(user).set(change).where(eq(user.id, "reader"));
    await handleEmailMessage(context, message());
    expect(mail.send).not.toHaveBeenCalled();
  });
  it("rechecks current subscription preferences and all-user policy", async () => {
    await ConfigRepo.upsertSystemConfig(storage.db, {
      ...DEFAULT_CONFIG,
      subscription: { allUserNotifyEnabled: true },
    });
    await storage.db.delete(BlogSubscriptionsTable);
    await notifySubscribersOfNewPost(context, post);
    await ConfigRepo.upsertSystemConfig(storage.db, {
      ...DEFAULT_CONFIG,
      subscription: { allUserNotifyEnabled: false },
    });
    await handleEmailMessage(context, message());
    expect(mail.send).not.toHaveBeenCalled();
  });
  it("keeps all-user delivery authorized by the current policy", async () => {
    await ConfigRepo.upsertSystemConfig(storage.db, {
      ...DEFAULT_CONFIG,
      subscription: { allUserNotifyEnabled: true },
    });
    await storage.db.delete(BlogSubscriptionsTable);
    await notifySubscribersOfNewPost(context, post);
    await handleEmailMessage(context, message());
    expect(mail.send).toHaveBeenCalledOnce();
  });
  it("rejects stale producer generation and stale content hashes", async () => {
    await notifySubscribersOfNewPost(context, {
      ...post,
      publicationGeneration: 1,
    });
    await notifySubscribersOfNewPost(context, {
      ...post,
      contentHash: "outdated-snapshot",
    });
    expect(send).not.toHaveBeenCalled();
  });
  it("retries D1 failures instead of silently discarding queued mail", async () => {
    await notifySubscribersOfNewPost(context, post);
    vi.spyOn(ConfigRepo, "getSystemConfig").mockRejectedValueOnce(
      new Error("private database details"),
    );
    await expect(handleEmailMessage(context, message())).rejects.toThrow(
      /^Subscription delivery access check failed$/,
    );
    expect(mail.send).not.toHaveBeenCalled();
  });
  it.each([
    "edited",
    "deleted",
  ])("drops queued moment previews after the moment is %s", async (change) => {
    const moment = {
      id: 7,
      content: doc("Moment preview"),
      images: [],
      videoUrl: null,
    };
    await storage.db.insert(MomentsTable).values(moment);
    await notifySubscribersOfUpdatedMoment(context, moment);
    if (change === "edited")
      await storage.db
        .update(MomentsTable)
        .set({ content: doc("Edited") })
        .where(eq(MomentsTable.id, 7));
    else await storage.db.delete(MomentsTable).where(eq(MomentsTable.id, 7));
    await handleEmailMessage(context, message());
    expect(mail.send).not.toHaveBeenCalled();
  });
  it("escapes title and site name in localized fallback HTML", async () => {
    const title = '<img src=x onerror="alert(1)">';
    await storage.db
      .update(PostsTable)
      .set({ title })
      .where(eq(PostsTable.id, 1));
    await ConfigRepo.upsertSystemConfig(storage.db, {
      ...DEFAULT_CONFIG,
      site: { ...DEFAULT_CONFIG.site, title: '<script>alert("site")</script>' },
    });
    await notifySubscribersOfNewPost(context, { ...post, title });
    expect(message().html).toContain("&lt;img");
    expect(message().html).toContain("&lt;script&gt;");
    expect(message().html).not.toContain(title);
    expect(message().html).not.toContain('<script>alert("site")</script>');
  });
});

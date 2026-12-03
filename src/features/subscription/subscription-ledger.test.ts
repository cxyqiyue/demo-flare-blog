import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BlogSubscriptionsTable,
  PostsTable,
  SubscriptionDeliveriesTable,
  user,
} from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import * as Data from "./data/subscription.data";
import * as Service from "./service/subscription.service";

vi.mock("cloudflare:workers", () => ({ env: {} }));
let storage: ReturnType<typeof createNodeD1> | undefined;
afterEach(() => {
  storage?.close();
  storage = undefined;
});
async function setup() {
  storage = createNodeD1();
  for (const id of ["a", "b", "c"]) {
    await storage.db
      .insert(user)
      .values({ id, name: id, email: `${id}@example.com` });
    await storage.db.insert(BlogSubscriptionsTable).values({ userId: id });
  }
  await storage.db.insert(PostsTable).values({
    ...post,
    status: "published",
    publishedAt: new Date("2020-01-01"),
    publicContentJson: { type: "doc", content: [] },
  });
  const send = vi.fn(async (_body: unknown) => undefined);
  return {
    db: storage.db,
    env: {
      DOMAIN: "example.com",
      LOCALE: "en",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
      BETTER_AUTH_URL: "https://example.com",
      ADMIN_EMAIL: "admin@example.com",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      QUEUE: { send },
    } as unknown as Env,
    send,
  };
}
const post = { id: 1, title: "Title", slug: "slug" };

describe("subscription recipient ledger", () => {
  it("retries only failed recipients after a partial queue failure", async () => {
    const context = await setup();
    let fail = true;
    const accepted: string[] = [];
    context.send.mockImplementation(async (body) => {
      const email = (body as { data: { to: string } }).data.to;
      if (fail && email === "b@example.com")
        throw new Error("queue unavailable");
      accepted.push(email);
    });
    await expect(
      Service.notifySubscribersOfNewPost(context, post),
    ).rejects.toThrow("queue unavailable");
    fail = false;
    await Service.notifySubscribersOfNewPost(context, post);
    expect(accepted.sort()).toEqual([
      "a@example.com",
      "b@example.com",
      "c@example.com",
    ]);
    const rows = await context.db.select().from(SubscriptionDeliveriesTable);
    expect(rows.every((row) => row.status === "queued")).toBe(true);
    expect(rows.find((row) => row.userId === "b")?.attempts).toBe(2);
  });

  it("gives concurrent requests one claim per recipient", async () => {
    const context = await setup();
    const outcomes = await Promise.allSettled([
      Service.notifySubscribersOfNewPost(context, post),
      Service.notifySubscribersOfNewPost(context, post),
    ]);
    expect(outcomes.some((outcome) => outcome.status === "fulfilled")).toBe(
      true,
    );
    const accepted = context.send.mock.calls.map(
      ([body]) => (body as { data: { to: string } }).data.to,
    );
    expect(accepted.sort()).toEqual([
      "a@example.com",
      "b@example.com",
      "c@example.com",
    ]);
  });

  it("recovers expired claims without letting the old token complete", async () => {
    const context = await setup();
    const key = {
      contentType: "article" as const,
      contentId: 7,
      contentHash: "hash",
      userId: "a",
    };
    const old = await Data.claimSubscriptionDelivery(
      context.db,
      key,
      "a@example.com",
    );
    expect(old.state).toBe("claimed");
    await context.db
      .update(SubscriptionDeliveriesTable)
      .set({ claimUntil: new Date(0) })
      .where(eq(SubscriptionDeliveriesTable.contentId, 7));
    const current = await Data.claimSubscriptionDelivery(
      context.db,
      key,
      "a@example.com",
    );
    expect(current.state).toBe("claimed");
    if (old.state !== "claimed" || current.state !== "claimed")
      throw new Error("missing claims");
    expect(
      await Data.finishSubscriptionDelivery(context.db, key, old.token, true),
    ).toBe(false);
    expect(
      await Data.finishSubscriptionDelivery(
        context.db,
        key,
        current.token,
        true,
      ),
    ).toBe(true);
  });
});

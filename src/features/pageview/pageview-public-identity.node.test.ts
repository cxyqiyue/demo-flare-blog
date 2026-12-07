import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handlePageviewMessages } from "@/features/pageview/api/pageview.consumer";
import * as PageviewRepo from "@/features/pageview/data/pageview.data";
import { PAGEVIEW_CACHE_KEYS } from "@/features/pageview/pageview.schema";
import * as PageviewService from "@/features/pageview/service/pageview.service";
import {
  PageViewsTable,
  PostsTable,
  type PublicPostSnapshot,
  user,
} from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";

vi.mock("@/features/cache/edge-cache.service", () => ({
  getJson: vi.fn(
    async (_context, _key, _schema, load: () => Promise<unknown>) => load(),
  ),
}));

let storage: ReturnType<typeof createNodeD1>;
const publishedAt = new Date("2020-01-01T00:00:00Z");

beforeEach(async () => {
  storage = createNodeD1();
  await storage.db.insert(user).values({
    id: "pv-owner",
    name: "Owner",
    email: "owner@example.com",
  });
});
afterEach(() => storage.close());

async function fixture(slug = "publication-a") {
  const snapshot: PublicPostSnapshot = {
    version: 1,
    title: "Publication A",
    summary: null,
    slug,
    readTimeInMinutes: 1,
    publishedAt: publishedAt.getTime() / 1000,
    updatedAt: publishedAt.getTime() / 1000,
    contentJson: null,
    category: null,
    tags: [],
    provenance: { metadata: "publication", body: "publication" },
  };
  const [post] = await storage.db
    .insert(PostsTable)
    .values({
      title: "Draft B",
      slug: `${slug}-editable-b`,
      publicSlug: slug,
      publicSnapshotJson: snapshot,
      authorId: "pv-owner",
      status: "published",
      publishedAt,
    })
    .returning();
  return post;
}

function context(userId: string | null = null, isSuperAdmin = false) {
  return {
    db: storage.db,
    env: {
      DB: storage.binding,
      ADMIN_EMAIL: "super@example.com",
      QUEUE: { send: vi.fn() },
    } as unknown as Env,
    executionCtx: { waitUntil: vi.fn() } as unknown as ExecutionContext,
    viewer: { userId, isSuperAdmin, unlockTokens: [] },
  };
}

describe("Pageview published identity on real SQLite / D1", () => {
  it("keeps counts at publication A after saving editable slug B", async () => {
    const post = await fixture();
    await storage.db
      .insert(PageViewsTable)
      .values({ postId: post.id, visitorHash: "first" });
    expect(
      await PageviewRepo.getViewCountsBySlugs(storage.db, [
        post.publicSlug!,
        post.slug,
      ]),
    ).toEqual({
      [post.publicSlug!]: 1,
    });
    expect(
      await PageviewService.getViewCounts(context(), [
        post.publicSlug!,
        post.slug,
      ]),
    ).toEqual({
      [post.publicSlug!]: 1,
    });
    expect(PAGEVIEW_CACHE_KEYS.viewCounts([post.publicSlug!])).toContain(
      "public-slug-v2",
    );
  });

  it.each([
    "draft",
    "scheduled",
    "undated",
  ] as const)("continues denying counts and recording for %s Posts for every privileged viewer", async (state) => {
    const post = await fixture();
    await storage.db
      .update(PostsTable)
      .set({
        status: state === "draft" ? "draft" : "published",
        publicSnapshotJson: null,
        publicSlug: null,
        publishedAt:
          state === "scheduled" ? new Date("2099-01-01T00:00:00Z") : null,
      })
      .where(eq(PostsTable.id, post.id));
    for (const viewer of [
      context(),
      context("pv-owner"),
      context("super", true),
    ]) {
      expect(await PageviewService.getViewCounts(viewer, [post.slug])).toEqual(
        {},
      );
      await PageviewService.recordPageView(viewer, {
        postId: post.id,
        visitorHash: "denied",
      });
      expect(viewer.env.QUEUE.send).not.toHaveBeenCalled();
    }
  });

  it("continues checking current visibility before returning published counts", async () => {
    const post = await fixture();
    await storage.db
      .insert(PageViewsTable)
      .values({ postId: post.id, visitorHash: "first" });
    await storage.db
      .update(PostsTable)
      .set({ visibility: "private" })
      .where(eq(PostsTable.id, post.id));
    expect(
      await PageviewService.getViewCounts(context(), [post.publicSlug!]),
    ).toEqual({});
    expect(
      await PageviewService.getViewCounts(context("pv-owner"), [
        post.publicSlug!,
      ]),
    ).toEqual({ [post.publicSlug!]: 1 });
  });
});

describe("Pageview queue deletion races on real SQLite / D1", () => {
  it("discards a Post deleted after enqueue without dropping other records", async () => {
    const deleted = await fixture("deleted");
    const alive = await fixture("alive");
    const queued = [
      { postId: deleted.id, visitorHash: "deleted-visitor" },
      { postId: alive.id, visitorHash: "alive-visitor" },
      { postId: 999999, visitorHash: "missing-visitor" },
    ];
    await storage.db.delete(PostsTable).where(eq(PostsTable.id, deleted.id));
    await handlePageviewMessages({ env: context().env }, queued);
    expect(
      await storage.db
        .select({
          postId: PageViewsTable.postId,
          visitorHash: PageViewsTable.visitorHash,
        })
        .from(PageViewsTable),
    ).toEqual([{ postId: alive.id, visitorHash: "alive-visitor" }]);
  });

  it("treats empty and entirely deleted batches as successful no-ops", async () => {
    const env = context().env;
    await expect(handlePageviewMessages({ env }, [])).resolves.toBeUndefined();
    await expect(
      handlePageviewMessages({ env }, [
        { postId: 999999, visitorHash: "missing" },
      ]),
    ).resolves.toBeUndefined();
    expect(await storage.db.select().from(PageViewsTable)).toEqual([]);
  });

  it("propagates real storage failures so the queue handler can retry", async () => {
    const post = await fixture();
    await storage.db.run(sql`
      CREATE TRIGGER fail_pageview_insert BEFORE INSERT ON page_views
      BEGIN SELECT RAISE(FAIL, 'temporary database failure'); END
    `);
    await expect(
      handlePageviewMessages({ env: context().env }, [
        { postId: post.id, visitorHash: "retry" },
      ]),
    ).rejects.toThrow();
    expect(await storage.db.select().from(PageViewsTable)).toEqual([]);
  });
});

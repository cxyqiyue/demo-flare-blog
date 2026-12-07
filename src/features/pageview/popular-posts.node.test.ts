import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as PageviewRepo from "@/features/pageview/data/pageview.data";
import * as PageviewService from "@/features/pageview/service/pageview.service";
import { PageViewsTable, PostsTable } from "@/lib/db/schema";
import type { PublicPostSnapshot } from "@/lib/db/schema/posts.table";
import { createNodeD1 } from "../../../tests/node-d1";

vi.mock("@/features/cache/cache.service", () => ({
  getVersion: vi.fn(async () => "popular-version"),
}));

let storage: ReturnType<typeof createNodeD1>;
let context: Parameters<typeof PageviewService.getPopularPosts>[0];
let writes: Promise<unknown>[];
const past = new Date("2020-01-01T00:00:00Z");
const future = new Date("2099-01-01T00:00:00Z");

function snapshot(
  slug: string,
  fields: Partial<PublicPostSnapshot> = {},
): PublicPostSnapshot {
  return {
    version: 1,
    title: "Published A",
    summary: "Snapshot summary",
    slug,
    readTimeInMinutes: 3,
    publishedAt: past.getTime() / 1000,
    updatedAt: past.getTime() / 1000,
    contentJson: null,
    category: null,
    tags: [],
    provenance: { metadata: "publication", body: "publication" },
    ...fields,
  };
}

async function seed(
  slug: string,
  views: number,
  fields: Partial<typeof PostsTable.$inferInsert> = {},
  viewedAt = new Date(Date.now() - 1_000),
) {
  const [post] = await storage.db
    .insert(PostsTable)
    .values({
      title: `Title ${slug}`,
      slug,
      status: "published",
      publishedAt: past,
      visibility: "public",
      ...fields,
    })
    .returning();
  await storage.db.insert(PageViewsTable).values(
    Array.from({ length: views }, (_, index) => ({
      postId: post.id,
      visitorHash: `visitor-${slug}-${index}`,
      createdAt: viewedAt,
    })),
  );
  return post;
}

async function flushWrites() {
  await Promise.all(writes.splice(0));
}

beforeEach(() => {
  storage = createNodeD1();
  writes = [];
  const entries = new Map<string, Response>();
  vi.stubGlobal("caches", {
    default: {
      match: vi.fn(async (request: Request) =>
        entries.get(request.url)?.clone(),
      ),
      put: vi.fn(async (request: Request, response: Response) => {
        entries.set(request.url, response.clone());
      }),
    },
  });
  context = {
    db: storage.db,
    env: {} as Env,
    executionCtx: {
      waitUntil: (task: Promise<unknown>) => {
        writes.push(task);
      },
    } as unknown as ExecutionContext,
  };
});

afterEach(async () => {
  await flushWrites();
  storage.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("popular Posts on real Node SQLite / D1 adapter", () => {
  it("filters restricted and ineligible Posts before the public limit without changing admin top pages", async () => {
    await seed("private", 25, { visibility: "private" });
    await seed("password", 24, {
      visibility: "password",
      passwordHash: "hash",
    });
    await seed("draft", 23, { status: "draft" });
    await seed("future", 22, { publishedAt: future });
    await seed("undated", 21, { publishedAt: null });
    await seed("snapshot-future", 20, {
      publicSlug: "snapshot-future",
      publicSnapshotJson: snapshot("snapshot-future", {
        publishedAt: future.getTime() / 1000,
      }),
    });
    await seed("out-of-window", 30, {}, past);
    const first = await seed("public-first", 4);
    const second = await seed("public-second", 2);
    const now = new Date();
    const start = new Date(now.getTime() - 30 * 86_400_000);
    expect(
      await PageviewRepo.getPublicTopPages(storage.db, start, now, 2),
    ).toEqual([
      { slug: first.slug, title: first.title, views: 4 },
      { slug: second.slug, title: second.title, views: 2 },
    ]);
    expect(
      (await PageviewService.getPopularPosts(context, 2)).map(
        (post) => post.id,
      ),
    ).toEqual([first.id, second.id]);
    expect(
      (await PageviewRepo.getTopPages(storage.db, start, now, 2)).map(
        (page) => page.slug,
      ),
    ).toEqual(["private", "password"]);
  });

  it("keeps published slug and metadata on cold and warm reads after editable slug changes", async () => {
    const post = await seed("editable-b", 3, {
      title: "Editable B",
      summary: "Editable summary B",
      publishedAt: future,
      publicSlug: "public-a",
      publicSnapshotJson: snapshot("public-a"),
    });
    const candidates = vi.spyOn(PageviewRepo, "getPublicTopPages");
    expect(await PageviewService.getPopularPosts(context, 1)).toMatchObject([
      {
        id: post.id,
        slug: "public-a",
        title: "Published A",
        summary: "Snapshot summary",
      },
    ]);
    await flushWrites();
    await storage.db
      .update(PostsTable)
      .set({
        slug: "editable-c",
        title: "Editable C",
        summary: "Editable summary C",
      })
      .where(eq(PostsTable.id, post.id));
    expect(await PageviewService.getPopularPosts(context, 1)).toMatchObject([
      {
        id: post.id,
        slug: "public-a",
        title: "Published A",
        summary: "Snapshot summary",
      },
    ]);
    expect(candidates).toHaveBeenCalledTimes(1);
    const now = new Date();
    expect(await PageviewRepo.getTopPages(storage.db, past, now, 1)).toEqual([
      { slug: "editable-c", title: "Editable C", views: 3 },
    ]);
  });

  it.each([
    "private",
    "password",
    "draft",
    "future",
  ] as const)("rechecks a warmed candidate changed to %s and fills the public limit without a cache-version bump", async (state) => {
    const first = await seed("first", 6);
    const second = await seed("second", 4);
    const third = await seed("third", 2);
    const candidates = vi.spyOn(PageviewRepo, "getPublicTopPages");
    expect(
      (await PageviewService.getPopularPosts(context, 2)).map(
        (post) => post.id,
      ),
    ).toEqual([first.id, second.id]);
    await flushWrites();
    // This control read proves the candidate order is actually warm.
    expect(
      (await PageviewService.getPopularPosts(context, 2)).map(
        (post) => post.id,
      ),
    ).toEqual([first.id, second.id]);
    expect(candidates).toHaveBeenCalledTimes(1);
    const change: Partial<typeof PostsTable.$inferInsert> =
      state === "draft"
        ? { status: "draft" }
        : state === "future"
          ? { publishedAt: future }
          : { visibility: state };
    await storage.db
      .update(PostsTable)
      .set(change)
      .where(eq(PostsTable.id, first.id));
    const popular = await PageviewService.getPopularPosts(context, 2);
    expect(popular.map((post) => post.id)).toEqual([second.id, third.id]);
    expect(popular.every((post) => post.visibility === "public")).toBe(true);
  });
});

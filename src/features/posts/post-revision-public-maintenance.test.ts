import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { getByID } from "@orama/orama";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PostsTable, TagsTable, user } from "@/lib/db/schema";
import { unwrap } from "@/lib/errors";
import { createNodeD1 } from "../../../tests/node-d1";
import * as PostRepo from "./data/posts.data";

const external = vi.hoisted(() => ({
  guardedKvPut: vi.fn(),
  bumpVersion: vi.fn(async () => undefined),
  purge: vi.fn(async () => undefined),
  notify: vi.fn(async () => undefined),
}));
vi.mock("cloudflare:workers", () => ({
  WorkflowEntrypoint: class {},
  env: {},
}));
vi.mock("@/features/cache/kv-write-guard", () => ({
  guardedKvPut: external.guardedKvPut,
}));
vi.mock("@/features/cache/cache.service", () => ({
  bumpVersion: external.bumpVersion,
}));
vi.mock("@/lib/invalidate", () => ({ purgePostCDNCache: external.purge }));
vi.mock("@/features/subscription/service/subscription.service", () => ({
  notifySubscribersOfNewPost: external.notify,
}));
vi.mock("@/features/media/service/post-media-access.service", () => ({
  assertPostMediaReferencesReadable: vi.fn(async () => true),
  mediaOwnOrigins: () => ["https://example.com"],
}));
vi.mock("@/features/posts/data/post-media.data", () => ({
  syncPostMedia: vi.fn(async () => undefined),
}));

let storage: ReturnType<typeof createNodeD1>;
let values: Map<string, Uint8Array | string>;
let background: Promise<unknown>[];
let env: Env;
let revisions: typeof import("./services/post-revisions.service");
let search: typeof import("@/features/search/service/search.service");
let store: typeof import("@/features/search/model/store");
let scheduled: typeof import("./workflows/scheduled-publish");
const createBatch = vi.fn(async () => []);
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const expected = (
  post: Pick<
    typeof PostsTable.$inferSelect,
    "authorId" | "publicationGeneration" | "saveToken"
  >,
) => ({
  authorId: post.authorId,
  generation: post.publicationGeneration,
  saveToken: post.saveToken,
});
function context() {
  return {
    db: storage.db,
    env,
    executionCtx: {
      waitUntil: (task: Promise<unknown>) => background.push(task),
    } as unknown as ExecutionContext,
  };
}
async function drain() {
  for (let index = 0; index < background.length; index++)
    await background[index];
}
async function fixture(publishedAt = new Date("2020-01-01")) {
  const draft = await PostRepo.insertPost(storage.db, {
    title: "Public A",
    slug: "public-a",
    summary: "Public A summary",
    authorId: "owner",
    contentJson: body("publicamberphrase"),
    publishedAt,
  });
  const [tagA, tagB] = await storage.db
    .insert(TagsTable)
    .values([{ name: "ambertag" }, { name: "privatetag" }])
    .returning();
  const publicA = (await PostRepo.updatePost(
    storage.db,
    draft.id,
    { status: "published" },
    expected(draft),
    { tagIds: [tagA.id] },
  ))!;
  const editableB = (await PostRepo.updatePost(
    storage.db,
    draft.id,
    {
      title: "Historical B",
      slug: "historical-b",
      summary: "Private summary",
      contentJson: body("privatezirconphrase"),
      publishedAt: new Date("2020-02-01"),
    },
    expected(publicA),
    { tagIds: [tagB.id] },
  ))!;
  const revision = unwrap(
    await revisions.createPostRevision(context(), {
      postId: publicA.id,
      reason: "manual",
    }),
  ).revision!;
  const current = (await PostRepo.updatePost(
    storage.db,
    draft.id,
    { title: "Current C", contentJson: body("currentdraftphrase") },
    expected(editableB),
  ))!;
  return { publicA, current, revision };
}
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
  storage = createNodeD1();
  await storage.db
    .insert(user)
    .values({ id: "owner", name: "Owner", email: "owner@example.com" });
  values = new Map();
  background = [];
  external.guardedKvPut
    .mockReset()
    .mockImplementation(
      async (_env: Env, key: string, value: Uint8Array | string) => {
        values.set(key, value);
        return true;
      },
    );
  external.bumpVersion.mockClear();
  external.purge.mockReset().mockResolvedValue(undefined);
  external.notify.mockClear();
  createBatch.mockClear();
  env = {
    DB: storage.binding,
    KV: {
      get: async (key: string, type: string) => {
        const value = values.get(key);
        return value === undefined
          ? null
          : type === "json" && typeof value === "string"
            ? JSON.parse(value)
            : value;
      },
    },
    SCHEDULED_PUBLISH_WORKFLOW: { createBatch },
  } as unknown as Env;
  revisions = await import("./services/post-revisions.service");
  search = await import("@/features/search/service/search.service");
  store = await import("@/features/search/model/store");
  scheduled = await import("./workflows/scheduled-publish");
});
afterEach(async () => {
  await drain();
  vi.restoreAllMocks();
  vi.useRealTimers();
  storage.close();
});
const hits = (q: string) =>
  search.search(context(), { q, limit: 10, v: "restore-test" });
const step = {
  sleepUntil: vi.fn(async () => undefined),
  do: async (_name: string, callback: () => Promise<unknown>) =>
    await callback(),
} as unknown as WorkflowStep;
async function runScheduled(params: ScheduledPublishWorkflowParams) {
  await Object.assign(
    Object.create(scheduled.ScheduledPublishWorkflow.prototype),
    {
      env,
      ctx: context().executionCtx,
    },
  ).run(
    { payload: params } as WorkflowEvent<ScheduledPublishWorkflowParams>,
    step,
  );
  await drain();
}

describe(
  "restore maintains the independent public A at the new generation",
  { timeout: 20_000 },
  () => {
    it("keeps A searchable without a rebuild and never indexes restored B, even when CDN purge fails", async () => {
      const { publicA, current, revision } = await fixture();
      await search.rebuildIndex(context());
      expect(await hits("ambertag")).toHaveLength(1);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      external.purge.mockRejectedValueOnce(
        new Error("synthetic purge failure"),
      );
      const restored = unwrap(
        await revisions.restorePostRevision(context(), {
          postId: publicA.id,
          revisionId: revision.id,
          saveToken: current.saveToken,
        }),
      ).post;
      await drain();
      expect(restored.title).toBe("Historical B");
      expect(restored.publicationGeneration).toBe(
        current.publicationGeneration + 1,
      );
      const stored = (await PostRepo.findPostById(storage.db, publicA.id))!;
      expect(stored.publicSnapshotJson).toEqual(publicA.publicSnapshotJson);
      expect(stored.publicContentJson).toEqual(publicA.publicContentJson);
      const indexed = getByID(await store.getOramaDb(env), String(publicA.id));
      expect(indexed).toMatchObject({
        title: "Public A",
        slug: "public-a",
        content: "publicamberphrase",
        tags: ["ambertag"],
        generation: restored.publicationGeneration,
      });
      expect(await hits("ambertag")).toHaveLength(1);
      expect(await hits("privatezirconphrase")).toEqual([]);
      expect(await hits("privatetag")).toEqual([]);
      expect(createBatch).not.toHaveBeenCalled();
      expect(external.notify).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(
        "Restored publication maintenance failed",
        expect.objectContaining({ operation: "invalidate caches" }),
      );
    });

    it("schedules frozen future A under a fresh generation and rejects the old task when due", async () => {
      const dateA = new Date("2030-01-02T12:00:00Z");
      const { publicA, current, revision } = await fixture(dateA);
      await search.rebuildIndex(context());
      const restored = unwrap(
        await revisions.restorePostRevision(context(), {
          postId: publicA.id,
          revisionId: revision.id,
          saveToken: current.saveToken,
        }),
      ).post;
      await drain();
      const params = {
        postId: publicA.id,
        generation: restored.publicationGeneration,
        publishedAt: dateA.toISOString(),
      };
      expect(createBatch).toHaveBeenCalledWith([
        {
          id: `post-${publicA.id}-scheduled-${restored.publicationGeneration}`,
          params,
        },
      ]);
      expect(
        getByID(await store.getOramaDb(env), String(publicA.id)),
      ).toBeUndefined();
      vi.setSystemTime(new Date("2030-01-02T00:00:00Z"));
      external.bumpVersion.mockClear();
      await runScheduled({
        ...params,
        generation: publicA.publicationGeneration,
      });
      expect(external.bumpVersion).not.toHaveBeenCalled();
      expect(external.notify).not.toHaveBeenCalled();
      expect(
        getByID(await store.getOramaDb(env), String(publicA.id)),
      ).toBeUndefined();
      await runScheduled(params);
      expect(external.bumpVersion).toHaveBeenCalled();
      expect(
        getByID(await store.getOramaDb(env), String(publicA.id)),
      ).toMatchObject({
        title: "Public A",
        content: "publicamberphrase",
        generation: restored.publicationGeneration,
      });
      expect(external.notify).toHaveBeenCalledOnce();
      expect(external.notify).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          id: publicA.id,
          title: "Public A",
          slug: "public-a",
          publicationGeneration: restored.publicationGeneration,
        }),
      );
    });

    it.each([
      "private",
      "draft",
    ] as const)("removes a stale search document when the restored current state is %s", async (state) => {
      const { publicA, current, revision } = await fixture();
      await search.rebuildIndex(context());
      if (state === "private")
        await storage.db
          .update(PostsTable)
          .set({ visibility: "private" })
          .where(eq(PostsTable.id, publicA.id));
      else
        await storage.db
          .update(PostsTable)
          .set({ status: "draft" })
          .where(eq(PostsTable.id, publicA.id));
      const target =
        state === "draft"
          ? unwrap(
              await revisions.createPostRevision(context(), {
                postId: publicA.id,
                reason: "manual",
              }),
            ).revision!
          : revision;
      if (state === "draft")
        await storage.db
          .update(PostsTable)
          .set({ title: "Another draft" })
          .where(eq(PostsTable.id, publicA.id));
      unwrap(
        await revisions.restorePostRevision(context(), {
          postId: publicA.id,
          revisionId: target.id,
          saveToken: current.saveToken,
        }),
      );
      await drain();
      expect(
        getByID(await store.getOramaDb(env), String(publicA.id)),
      ).toBeUndefined();
      expect(await hits("ambertag")).toEqual([]);
      expect(createBatch).not.toHaveBeenCalled();
      expect(external.notify).not.toHaveBeenCalled();
    });
  },
);

import { gunzipSync, gzipSync } from "node:zlib";
import { getByID, insert, save } from "@orama/orama";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as RevisionRepo from "@/features/posts/data/post-revisions.data";
import * as PostRepo from "@/features/posts/data/posts.data";
import { createMyDb } from "@/features/search/model/schema";
import { PostsTable, TagsTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../../tests/node-d1";

// Only the external KV writer is replaced. SQLite, repository CAS writes,
// Orama tokenization/serialization, D1 fallback and the service are real.
const mocks = vi.hoisted(() => ({ guardedKvPut: vi.fn() }));
vi.mock("@/features/cache/kv-write-guard", () => ({
  guardedKvPut: mocks.guardedKvPut,
}));

type StoredPost = NonNullable<
  Awaited<ReturnType<typeof PostRepo.findPostById>>
>;
let database: ReturnType<typeof createNodeD1>;
let values: Map<string, Uint8Array | string>;
let env: Env;
let service: typeof import("./search.service");
let store: typeof import("../model/store");
const publishedAt = new Date("2020-01-01T00:00:00.000Z");
const publicTag = "amberlantern";
const draftTag = "ultramarinequasar";
const draftBody = "privatedraftbodyphrase";
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const expected = (post: StoredPost) => ({
  authorId: post.authorId,
  generation: post.publicationGeneration,
  saveToken: post.saveToken,
});
const revision = (post: StoredPost) => ({
  title: post.title,
  slug: post.slug,
  summary: post.summary,
  status: post.status,
  publishedAt: post.publishedAt?.toISOString() ?? null,
  readTimeInMinutes: post.readTimeInMinutes,
  contentJson: post.contentJson,
  tagIds: [],
  categoryId: null,
});
const context = () => ({ db: database.db, env });
const search = (q: string) =>
  service.search(context(), { q, limit: 25, v: "public-snapshot-test" });

beforeEach(async () => {
  vi.resetModules();
  database = createNodeD1();
  values = new Map();
  mocks.guardedKvPut
    .mockReset()
    .mockImplementation(
      async (_env: Env, key: string, value: Uint8Array | string) => {
        values.set(key, value);
        return true;
      },
    );
  env = {
    DB: database.binding,
    KV: {
      get: async (key: string, type: string) => {
        const value = values.get(key);
        if (value === undefined) return null;
        return type === "json" && typeof value === "string"
          ? JSON.parse(value)
          : value;
      },
    },
  } as unknown as Env;
  store = await import("../model/store");
  service = await import("./search.service");
}, 30_000);
afterEach(() => database.close());

async function publishA() {
  const inserted = await PostRepo.insertPost(database.db, {
    title: "Authoritative title",
    slug: "authoritative-a",
    summary: "Authoritative summary",
    contentJson: body("authoritativebodyphrase"),
    publishedAt,
  });
  const draft = (await PostRepo.findPostById(database.db, inserted.id))!;
  const [tag] = await database.db
    .insert(TagsTable)
    .values({ name: publicTag })
    .returning();
  const published = await PostRepo.updatePost(
    database.db,
    draft.id,
    { status: "published" },
    expected(draft),
    { tagIds: [tag.id] },
  );
  expect(published?.publicSnapshotJson).not.toBeNull();
  return published!;
}

async function editB(post: StoredPost) {
  const [tag] = await database.db
    .insert(TagsTable)
    .values({ name: draftTag })
    .returning();
  const edited = await PostRepo.updatePost(
    database.db,
    post.id,
    {
      title: "Draft title",
      slug: "editable-b",
      summary: "Draft summary",
      contentJson: body(draftBody),
    },
    expected(post),
    { tagIds: [tag.id] },
  );
  expect(edited).not.toBeNull();
  return edited!;
}

async function restoreLegacyPublished() {
  // This is the bodyless-draft shape migration0038 intentionally leaves null.
  // Historical status restoration does not fabricate an earlier public body.
  const inserted = await PostRepo.insertPost(database.db, {
    title: "Legacy neutral title",
    slug: "legacy-restore",
    summary: "Neutral summary",
    contentJson: body(draftBody),
    publishedAt,
  });
  const draft = (await PostRepo.findPostById(database.db, inserted.id))!;
  const restored = await RevisionRepo.restorePostSnapshot(database.db, {
    postId: draft.id,
    snapshot: { ...revision(draft), status: "published" },
    expected: expected(draft),
    backupRevision: {
      reason: "restore_backup",
      snapshotJson: revision(draft),
      snapshotHash: "legacy-backup",
    },
  });
  expect(restored?.status).toBe("published");
  expect(restored?.publicSnapshotJson).toBeNull();
  expect(restored?.publicContentJson).toBeNull();
  const [tag] = await database.db
    .insert(TagsTable)
    .values({ name: draftTag })
    .returning();
  const edited = await PostRepo.updatePost(
    database.db,
    draft.id,
    {},
    expected(restored!),
    { tagIds: [tag.id] },
  );
  expect(edited?.publicationGeneration).toBe(restored!.publicationGeneration);
  expect(edited?.publicSnapshotJson).toBeNull();
  return edited!;
}

async function seedLegacyIndex(post: StoredPost, compressed: boolean) {
  const legacy = await createMyDb();
  await insert(legacy, {
    id: String(post.id),
    generation: post.publicationGeneration,
    title: post.title,
    slug: post.slug,
    summary: post.summary ?? "",
    content: draftBody,
    tags: [draftTag],
  });
  const json = JSON.stringify(save(legacy));
  values.set(
    "search:index:v3",
    compressed ? gzipSync(json) : new TextEncoder().encode(json),
  );
  values.set(
    "search:index:meta:v3",
    JSON.stringify({ version: "pre-snapshot-format" }),
  );
}

function persistedEnvelope() {
  const bytes = values.get("search:index:v3") as Uint8Array;
  return JSON.parse(gunzipSync(bytes).toString()) as {
    formatVersion: number;
    index: unknown;
  };
}

describe("authoritative public search snapshots", () => {
  it.each([
    false,
    true,
  ])("keeps A metadata/tags and never indexes B (missing public body=%s)", async (missingBody) => {
    const published = await publishA();
    if (missingBody) {
      await database.db
        .update(PostsTable)
        .set({
          publicContentJson: null,
          publicSnapshotJson: {
            ...published.publicSnapshotJson!,
            contentJson: null,
          },
        })
        .where(eq(PostsTable.id, published.id));
    }
    const baseline = (await PostRepo.findPostById(database.db, published.id))!;
    const edited = await editB(baseline);
    expect(edited.publicSnapshotJson?.tags.map((tag) => tag.name)).toEqual([
      publicTag,
    ]);
    await service.rebuildIndex(context());
    expect(await search(draftTag)).toEqual([]);
    expect(await search(draftBody)).toEqual([]);
    const hits = await search(publicTag);
    expect(hits).toHaveLength(1);
    expect(hits[0].post).toMatchObject({
      title: "Authoritative title",
      slug: "authoritative-a",
      summary: "Authoritative summary",
      tags: [publicTag],
    });
    const indexed = getByID(await store.getOramaDb(env), String(published.id));
    expect(indexed?.content).toBe(missingBody ? "" : "authoritativebodyphrase");
    expect(indexed?.tags).toEqual([publicTag]);
  });

  it("does not promote live tags or draft body after a real historical published restore", async () => {
    const restored = await restoreLegacyPublished();
    await service.rebuildIndex(context());
    expect(await search(draftTag)).toEqual([]);
    expect(await search(draftBody)).toEqual([]);
    const indexed = getByID(await store.getOramaDb(env), String(restored.id));
    expect(indexed?.tags).toEqual([]);
    expect(indexed?.content).toBe("");
    const hits = await search("Legacy");
    expect(hits).toHaveLength(1);
    expect(hits[0].post.tags).toEqual([]);
    expect(hits[0].matches.contentSnippet).toBeNull();
    expect(
      (await PostRepo.findPostById(database.db, restored.id))
        ?.publicContentJson,
    ).toBeNull();
  });

  it.each([
    false,
    true,
  ])("rebuilds a same-generation legacy serialized index before serving hits (gzip=%s)", async (compressed) => {
    const post = await restoreLegacyPublished();
    await seedLegacyIndex(post, compressed);
    expect(await search(draftTag)).toEqual([]);
    expect(await search(draftBody)).toEqual([]);
    expect(persistedEnvelope().formatVersion).toBe(4);
    expect(store.isOramaIndexCurrent(await store.getOramaDb(env))).toBe(true);
    const writes = mocks.guardedKvPut.mock.calls.length;
    expect(await search("Legacy")).toHaveLength(1);
    expect(mocks.guardedKvPut).toHaveBeenCalledTimes(writes);
  });

  it("does not attest the entire legacy index when one document is upserted", async () => {
    const post = await restoreLegacyPublished();
    await seedLegacyIndex(post, false);
    await service.upsert(
      { env },
      {
        id: post.id + 100,
        title: "One safe update",
        slug: "single-update",
        summary: "",
        contentJson: null,
        tags: [],
      },
      { immediate: true, generation: 1 },
    );
    expect(persistedEnvelope().formatVersion).toBe(0);
    expect(store.isOramaIndexCurrent(await store.getOramaDb(env))).toBe(false);

    // Cold-load the partial write: a format marker must survive serialization,
    // and a safe write to one unrelated doc cannot validate the other old docs.
    vi.resetModules();
    store = await import("../model/store");
    service = await import("./search.service");
    expect(await search(draftTag)).toEqual([]);
    expect(persistedEnvelope().formatVersion).toBe(4);
    expect(getByID(await store.getOramaDb(env), String(post.id))?.tags).toEqual(
      [],
    );
  });

  it("rebuilds an old serialized index from D1 when KV has no payload", async () => {
    const post = await restoreLegacyPublished();
    await seedLegacyIndex(post, true);
    const oldIndex = await store.getOramaDb(env);
    await store.persistOramaDb(env, oldIndex);
    expect(persistedEnvelope().formatVersion).toBe(0);
    values.clear();
    vi.resetModules();
    store = await import("../model/store");
    service = await import("./search.service");
    expect(store.isOramaIndexCurrent(await store.getOramaDb(env))).toBe(false);
    expect(await search(draftTag)).toEqual([]);
    expect(await search(draftBody)).toEqual([]);
    expect(persistedEnvelope().formatVersion).toBe(4);
  });

  it("rejects same-generation draft tags introduced by a delayed upsert into a current index", async () => {
    const post = await publishA();
    await service.rebuildIndex(context());
    await service.upsert(
      { env },
      {
        id: post.id,
        title: post.title,
        slug: post.slug,
        summary: post.summary,
        contentJson: post.publicContentJson,
        tags: [draftTag],
      },
      { immediate: true, generation: post.publicationGeneration },
    );
    expect(store.isOramaIndexCurrent(await store.getOramaDb(env))).toBe(true);
    expect(await search(draftTag)).toEqual([]);
  });

  it("rechecks live gates even when the serialized index format is current", async () => {
    const post = await publishA();
    await service.rebuildIndex(context());
    for (const visibility of ["private", "password"] as const) {
      await database.db
        .update(PostsTable)
        .set({ visibility })
        .where(eq(PostsTable.id, post.id));
      expect(await search(publicTag)).toEqual([]);
    }
    await database.db
      .update(PostsTable)
      .set({ visibility: "public", status: "draft" })
      .where(eq(PostsTable.id, post.id));
    expect(await search(publicTag)).toEqual([]);
  });
});

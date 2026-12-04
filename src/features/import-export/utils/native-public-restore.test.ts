import type { JSONContent } from "@tiptap/react";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reserveMediaDeletion } from "@/features/media/data/media-references.data";
import { PostsTable } from "@/lib/db/schema";
import {
  cleanupIncompleteImports,
  commitImportPost,
  readImportCheckpoint,
  reserveImportPost,
  rollbackImportReservation,
} from "../data/native-import.data";
import type { ArchivePost, NativeArchive } from "../native-archive.schema";
import { validateNativeArchive } from "../native-archive.schema";
import { createNativeExport } from "./native-export";
import {
  readNativeArchive,
  restoredMediaKey,
  restoreNativePost,
} from "./native-import";
import { parseZip } from "./zip";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/media/service/link-access.service", () => ({
  resolveProxiedMedia: vi.fn(),
}));
const at = "2020-01-02T03:04:05.000Z";
const later = "2021-02-03T04:05:06.000Z";
const body = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
let storage: ReturnType<typeof createNodeD1>;
let env: Env;
let objects: Map<string, Uint8Array>;
const rows = async (query: string, binding = storage.binding) =>
  (await binding.prepare(query).all<Record<string, unknown>>()).results;
function archive(): NativeArchive {
  const post: ArchivePost = {
    id: 17,
    title: "Draft B",
    slug: "draft-b",
    summary: "Draft summary B",
    status: "published",
    visibility: "public",
    authorEmail: "author@example.com",
    contentJson: body("DRAFT_B"),
    publicContentJson: body("PUBLIC_A"),
    publicContentRenderVersion: "public-render-a",
    passwordChannel: null,
    passwordHint: null,
    readTimeInMinutes: 23,
    publishedAt: at,
    pinnedAt: null,
    createdAt: at,
    updatedAt: later,
    tags: [{ name: "Draft tag B", createdAt: later }],
    category: { name: "Draft category B", createdAt: later },
    publicCategory: { name: "Public category A", createdAt: at },
    publicSlug: "public-a",
    publicTags: [{ name: "Public tag A", createdAt: at }],
    publicSnapshotJson: {
      version: 1,
      title: "Public A",
      slug: "public-a",
      summary: "Public summary A",
      readTimeInMinutes: 7,
      publishedAt: 1577934245,
      updatedAt: 1577934245,
      contentJson: body("PUBLIC_A"),
      category: { id: 801, name: "Public category A" },
      tags: [{ id: 901, name: "Public tag A", createdAt: 1577934245 }],
      provenance: { metadata: "publication", body: "publication" },
    },
  };
  return {
    version: "2.0",
    origins: ["https://old.example"],
    posts: [post],
    comments: [],
    pageViews: [],
    media: [],
  };
}
async function seedAuthor(binding = storage.binding) {
  await binding
    .prepare(
      "INSERT INTO user(id,name,email,email_verified,role) VALUES ('author','Author','author@example.com',1,'admin')",
    )
    .run();
}
async function reserve(source: NativeArchive, task = "task-cas") {
  return (await reserveImportPost(
    env,
    task,
    "17",
    source.posts[0],
    "author",
    [],
  ))!;
}
async function commit(
  source: NativeArchive,
  checkpoint: NonNullable<Awaited<ReturnType<typeof reserveImportPost>>>,
  task = "task-cas",
) {
  await commitImportPost(
    env,
    task,
    "17",
    source.posts[0],
    "author",
    [],
    [],
    [],
    checkpoint,
  );
}
function withMedia(source = archive()) {
  const media = {
    id: "m1",
    provider: "r2",
    key: "public.png",
    path: "media/public.png",
    fileName: "public.png",
    mimeType: "image/png",
    sizeInBytes: 1,
    createdAt: at,
  };
  source.media.push(media);
  source.posts[0].publicSnapshotJson!.summary = "[A](/images/public.png)";
  return { source, media, files: { "media/public.png": new Uint8Array([7]) } };
}
beforeEach(async () => {
  storage = createNodeD1();
  objects = new Map();
  env = {
    DB: storage.binding,
    DOMAIN: "https://new.example",
    R2: {
      put: vi.fn(async (key: string, bytes: Uint8Array) => {
        objects.set(key, bytes);
      }),
      get: vi.fn(async (key: string) => {
        const bytes = objects.get(key);
        return bytes
          ? {
              size: bytes.length,
              body: new Blob([Uint8Array.from(bytes).buffer]).stream(),
            }
          : null;
      }),
      delete: vi.fn(async (key: string) => {
        objects.delete(key);
      }),
    },
  } as unknown as Env;
  await seedAuthor();
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("native archive publication and guarded restore", () => {
  it("roundtrips public A plus saved draft B and remaps each taxonomy into a different target database", async () => {
    const { source, files } = withMedia();
    await restoreNativePost(
      env,
      files,
      validateNativeArchive(source),
      source.posts[0],
      "task-source",
      "17",
      "en",
    );
    const exported = await createNativeExport(env, {});
    const exportFiles = parseZip(exported.bytes);
    const backup = readNativeArchive(exportFiles)!;
    expect(backup.posts[0]).toMatchObject({
      title: "Draft B",
      slug: "draft-b",
      summary: "Draft summary B",
      readTimeInMinutes: 23,
      publicSlug: "public-a",
      contentJson: body("DRAFT_B"),
      publicContentJson: body("PUBLIC_A"),
      tags: [{ name: "Draft tag B" }],
      publicTags: [{ name: "Public tag A" }],
      publicSnapshotJson: {
        title: "Public A",
        slug: "public-a",
        readTimeInMinutes: 7,
        updatedAt: 1577934245,
        provenance: { metadata: "publication", body: "publication" },
      },
    });
    expect(backup.media).toHaveLength(1);
    const target = createNodeD1();
    try {
      await seedAuthor(target.binding);
      await target.binding.exec(
        "INSERT INTO categories(id,name) VALUES (801,'Unrelated category'),(802,'Public category A'); INSERT INTO tags(id,name) VALUES (901,'Unrelated tag'),(902,'Public tag A')",
      );
      const targetEnv = { ...env, DB: target.binding };
      await restoreNativePost(
        targetEnv,
        exportFiles,
        backup,
        backup.posts[0],
        "task-target",
        "17",
        "en",
      );
      const [post] = await rows("SELECT * FROM posts", target.binding);
      const snapshot = JSON.parse(post.public_snapshot_json as string);
      expect(post).toMatchObject({
        title: "Draft B",
        slug: "draft-b",
        summary: "Draft summary B",
        public_slug: "public-a",
        status: "published",
        updated_at: 1612325106,
      });
      expect(snapshot).toMatchObject({
        title: "Public A",
        category: { id: 802, name: "Public category A" },
        tags: [{ id: 902, name: "Public tag A", createdAt: 1577934245 }],
        contentJson: body("PUBLIC_A"),
      });
      expect(snapshot.summary).toContain("/images/restored/task-target/");
      expect(snapshot.summary).not.toContain("task-source/");
      expect(post.content_json).toContain("DRAFT_B");
      expect(post.public_content_json).not.toContain("DRAFT_B");
      expect(
        await rows(
          "SELECT c.name edit,p.name public FROM post_categories a JOIN categories c ON c.id=a.category_id JOIN categories p ON p.id=a.public_category_id",
          target.binding,
        ),
      ).toEqual([{ edit: "Draft category B", public: "Public category A" }]);
      expect(
        await rows(
          "SELECT t.name FROM post_tags a JOIN tags t ON t.id=a.tag_id",
          target.binding,
        ),
      ).toEqual([{ name: "Draft tag B" }]);
      expect(
        await rows(
          "SELECT tag_id,name,created_at FROM public_post_tags",
          target.binding,
        ),
      ).toEqual([
        { tag_id: 902, name: "Public tag A", created_at: 1577934245 },
      ]);
      const secondBackup = readNativeArchive(
        parseZip((await createNativeExport(targetEnv, {})).bytes),
      )!;
      expect(secondBackup.posts[0].publicSnapshotJson).toEqual(snapshot);
    } finally {
      target.close();
    }
  });

  it("preserves public taxonomy names and frozen dates after target taxonomy is renamed", async () => {
    const source = archive();
    await restoreNativePost(
      env,
      {},
      source,
      source.posts[0],
      "task-rename",
      "17",
      "en",
    );
    await storage.binding.exec(
      "UPDATE tags SET name='Renamed live tag' WHERE name='Public tag A'; UPDATE categories SET name='Renamed live category' WHERE name='Public category A'",
    );
    const backup = readNativeArchive(
      parseZip((await createNativeExport(env, {})).bytes),
    )!;
    expect(backup.posts[0].publicTags).toEqual([
      { name: "Public tag A", createdAt: at },
    ]);
    expect(backup.posts[0].publicCategory?.name).toBe("Public category A");
    expect(backup.posts[0].publicSnapshotJson?.category?.name).toBe(
      "Public category A",
    );
  });

  it("issues independent reservation and commit save tokens", async () => {
    const source = archive();
    const checkpoint = await reserve(source);
    const [reserved] = await rows(
      "SELECT save_token,publication_generation FROM posts",
    );
    expect(checkpoint.saveToken).toBe(reserved.save_token);
    expect(checkpoint.saveToken).toMatch(/^[a-f0-9-]{36}$/);
    expect(checkpoint.checkpointToken).not.toBe(checkpoint.saveToken);
    await commit(source, checkpoint);
    const [completed] = await rows(
      "SELECT save_token,publication_generation FROM posts",
    );
    expect(completed.save_token).not.toBe(checkpoint.saveToken);
    expect(completed.publication_generation).toBe(
      reserved.publication_generation,
    );
  });

  it.each([
    "save-token",
    "receipt",
    "public-tag",
    "snapshot",
  ])("rejects stale %s without relation or marker changes, and cleanup preserves the adopted row", async (kind) => {
    const source = archive();
    const checkpoint = await reserve(source);
    if (kind === "save-token")
      await storage.binding
        .prepare("UPDATE posts SET save_token=? WHERE id=?")
        .bind(crypto.randomUUID(), checkpoint.postId)
        .run();
    if (kind === "receipt")
      await storage.binding.exec(
        "UPDATE task_progress SET progress_json=json_set(progress_json,'$.checkpointToken','replacement') WHERE type='import-checkpoint'",
      );
    if (kind === "public-tag")
      await storage.binding.exec(
        `INSERT INTO tags(name) VALUES ('Author public tag'); INSERT INTO public_post_tags(post_id,tag_id,name,created_at) SELECT ${checkpoint.postId},id,name,1577934245 FROM tags WHERE name='Author public tag'`,
      );
    if (kind === "snapshot")
      await storage.binding
        .prepare(
          "UPDATE posts SET public_snapshot_json=json_set(public_snapshot_json,'$.summary','Author metadata') WHERE id=?",
        )
        .bind(checkpoint.postId)
        .run();
    const tables = [
      "posts",
      "tags",
      "categories",
      "post_tags",
      "public_post_tags",
      "post_categories",
      "media_references",
      "media_reference_sources",
    ];
    const before = await Promise.all(
      tables.map((table) => rows(`SELECT * FROM ${table}`)),
    );
    await expect(commit(source, checkpoint)).rejects.toThrow(
      "reservation changed",
    );
    // A changed receipt owns cleanup only when it still matches its original save.
    if (kind !== "receipt") await cleanupIncompleteImports(env, "task-cas");
    expect(
      await Promise.all(tables.map((table) => rows(`SELECT * FROM ${table}`))),
    ).toEqual(before);
  });

  it.each([
    "legacy-body",
    "missing-body",
  ])("reads old v2 %s honestly without promoting editable content", async (kind) => {
    const source = archive();
    const post = source.posts[0];
    delete post.publicSnapshotJson;
    delete post.publicSlug;
    delete post.publicTags;
    if (kind === "missing-body") post.publicContentJson = null;
    await restoreNativePost(
      env,
      {},
      validateNativeArchive(source),
      post,
      "task-old",
      "17",
      "en",
    );
    const [saved] = await rows("SELECT * FROM posts");
    expect(saved.content_json).toContain("DRAFT_B");
    if (kind === "legacy-body") {
      expect(saved.status).toBe("published");
      expect(JSON.parse(saved.public_snapshot_json as string)).toMatchObject({
        title: "Draft B",
        contentJson: body("PUBLIC_A"),
        provenance: {
          metadata: "legacy-current-public-behavior",
          body: "legacy-public-content",
        },
      });
    } else {
      expect(saved.status).toBe("draft");
      expect(saved.public_content_json).toBeNull();
      expect(saved.public_snapshot_json).toBeNull();
      expect(saved.public_slug).toBeNull();
    }
  });

  it("rejects mismatched public snapshot and cross-namespace slug collisions before restore", () => {
    const source = archive();
    source.posts[0].publicSnapshotJson!.contentJson = body("WRONG");
    expect(() => validateNativeArchive(source)).toThrow(
      "snapshot body mismatch",
    );
    const collision = archive();
    collision.posts.push({
      ...collision.posts[0],
      id: 18,
      slug: "public-a",
      publicSlug: "other-a",
      publicSnapshotJson: {
        ...collision.posts[0].publicSnapshotJson!,
        slug: "other-a",
      },
    });
    expect(() => validateNativeArchive(collision)).toThrow("slug reservation");
  });

  it("skips a public-slug collision before uploading media", async () => {
    const { source, files } = withMedia();
    await storage.db.insert(PostsTable).values({
      title: "Existing",
      slug: "existing",
      publicSlug: "public-a",
      authorId: "author",
    });
    expect(
      await restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-collision",
        "17",
        "en",
      ),
    ).toMatchObject({ skipped: true });
    expect(env.R2.put).not.toHaveBeenCalled();
    expect(await rows("SELECT id FROM posts")).toHaveLength(1);
    expect(await rows("SELECT * FROM media_references")).toHaveLength(0);
  });

  it("writes marker and references in the raw reservation/commit batches despite unrelated tombstones", async () => {
    await reserveMediaDeletion(storage.db, {
      provider: "r2",
      key: "unrelated.png",
      url: "/images/unrelated.png",
    });
    const { source, files } = withMedia();
    await restoreNativePost(
      env,
      files,
      source,
      source.posts[0],
      "task-guard",
      "17",
      "en",
    );
    expect(
      await rows(
        "SELECT * FROM media_reference_sources WHERE source_type='post'",
      ),
    ).toHaveLength(1);
    expect(
      await rows(
        "SELECT key FROM media_references WHERE provider='r2' AND key='restored/task-guard/3137/m1.png'",
      ),
    ).toEqual([{ key: "restored/task-guard/3137/m1.png" }]);
    expect(await rows("SELECT status FROM posts")).toEqual([
      { status: "published" },
    ]);
  });

  it("lets deletion win between archive reference preflight and the reservation batch", async () => {
    const { source, files, media } = withMedia();
    const key = restoredMediaKey("task-race", "17", media);
    const batch = storage.binding.batch.bind(storage.binding);
    vi.spyOn(storage.binding, "batch").mockImplementationOnce(
      async (statements) => {
        expect(
          (
            await reserveMediaDeletion(storage.db, {
              provider: "r2",
              key,
              url: `/images/${key}`,
            })
          ).reservation,
        ).toBeTruthy();
        return batch(statements);
      },
    );
    await expect(
      restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-race",
        "17",
        "en",
      ),
    ).rejects.toThrow("media reference changed");
    expect(env.R2.put).not.toHaveBeenCalled();
    for (const table of [
      "posts",
      "task_progress",
      "media_references",
      "media_reference_sources",
    ])
      expect(await rows(`SELECT * FROM ${table}`)).toHaveLength(0);
  });

  it.each([
    "snapshot",
    "comment",
  ])("keeps %s-only references pinned while an R2 restore is paused, so restore wins deletion", async (kind) => {
    const { source, files, media } = withMedia();
    if (kind === "comment") {
      source.posts[0].publicSnapshotJson!.summary = "Public summary A";
      source.comments.push({
        id: 1,
        postId: 17,
        rootId: null,
        replyToCommentId: null,
        content: {
          type: "doc",
          content: [{ type: "image", attrs: { src: "/images/public.png" } }],
        },
        status: "published",
        aiReason: null,
        userEmail: "author@example.com",
        createdAt: at,
        updatedAt: at,
      });
    }
    const key = restoredMediaKey("task-pinned", "17", media);
    vi.mocked(env.R2.put).mockImplementationOnce(async (target, bytes) => {
      expect(
        (
          await reserveMediaDeletion(storage.db, {
            provider: "r2",
            key,
            url: `/images/${key}`,
          })
        ).reason,
      ).toBe("MEDIA_IN_USE");
      objects.set(String(target), bytes as Uint8Array);
      return null as unknown as R2Object;
    });
    await restoreNativePost(
      env,
      files,
      source,
      source.posts[0],
      "task-pinned",
      "17",
      "en",
    );
    expect(await rows("SELECT * FROM media_deletion_ledger")).toHaveLength(0);
    expect(objects.has(key)).toBe(true);
  });

  it("cleans a late R2 put that finishes after concurrent rollback and deletion", async () => {
    const { source, files, media } = withMedia();
    const key = restoredMediaKey("task-late", "17", media);
    vi.mocked(env.R2.put).mockImplementationOnce(async (target, bytes) => {
      await cleanupIncompleteImports(env, "task-late");
      expect((await readImportCheckpoint(env, "task-late", "17"))?.phase).toBe(
        "rolled-back",
      );
      expect(await rows("SELECT state FROM media_deletion_ledger")).toEqual([
        { state: "done" },
      ]);
      // Simulate an already-started remote request completing after the cleanup response.
      objects.set(String(target), bytes as Uint8Array);
      return null as unknown as R2Object;
    });
    await expect(
      restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-late",
        "17",
        "en",
      ),
    ).rejects.toThrow("reservation changed");
    expect(objects.has(key)).toBe(false);
    expect(await rows("SELECT * FROM posts")).toHaveLength(0);
    expect(
      await rows("SELECT state,attempts FROM media_deletion_ledger"),
    ).toEqual([{ state: "done", attempts: 2 }]);
    expect(await rows("SELECT * FROM media_references")).toHaveLength(0);
  });

  it("rejects a previously deleted unknown direct alias in snapshot metadata", async () => {
    const source = archive();
    const direct = "https://cdn.example/deleted.png";
    source.posts[0].publicSnapshotJson!.summary = `[deleted](${direct})`;
    await reserveMediaDeletion(storage.db, {
      provider: "r2",
      key: "removed.png",
      url: direct,
    });
    await expect(reserve(source)).rejects.toThrow("media reference changed");
    expect(await rows("SELECT * FROM posts")).toHaveLength(0);
  });

  it("rolls back pins and retries failed R2 cleanup without deleting completed or adopted media", async () => {
    const { source, files, media } = withMedia();
    const key = restoredMediaKey("task-clean", "17", media);
    await storage.binding.exec(
      "CREATE TRIGGER archive_pause BEFORE UPDATE OF status ON posts WHEN NEW.status='published' BEGIN SELECT RAISE(ABORT,'pause import'); END",
    );
    await expect(
      restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-clean",
        "17",
        "en",
      ),
    ).rejects.toThrow("pause import");
    expect(
      await rows(
        `SELECT * FROM media_references WHERE provider='r2' AND key='${key}'`,
      ),
    ).toHaveLength(1);
    vi.mocked(env.R2.delete).mockRejectedValueOnce(
      new Error("remote cleanup failure"),
    );
    await expect(cleanupIncompleteImports(env, "task-clean")).rejects.toThrow(
      "remote cleanup failure",
    );
    expect((await readImportCheckpoint(env, "task-clean", "17"))?.phase).toBe(
      "rolled-back",
    );
    expect(await rows("SELECT * FROM posts")).toHaveLength(0);
    expect(await rows("SELECT * FROM media_reference_sources")).toHaveLength(0);
    expect(
      await rows("SELECT state,attempts FROM media_deletion_ledger"),
    ).toEqual([{ state: "pending", attempts: 1 }]);
    await cleanupIncompleteImports(env, "task-clean");
    expect(objects.has(key)).toBe(false);
    expect(
      await rows("SELECT state,attempts FROM media_deletion_ledger"),
    ).toEqual([{ state: "done", attempts: 2 }]);
    await storage.binding.exec("DROP TRIGGER archive_pause");
    await expect(
      restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-clean",
        "17",
        "en",
      ),
    ).rejects.toThrow("rolled back");
    const clean = archive();
    await restoreNativePost(
      env,
      {},
      clean,
      clean.posts[0],
      "task-complete",
      "17",
      "en",
    );
    const before = await rows("SELECT * FROM posts");
    expect(await rollbackImportReservation(env, "task-complete", "17")).toBe(
      false,
    );
    await cleanupIncompleteImports(env, "task-complete");
    expect(await rows("SELECT * FROM posts")).toEqual(before);
  });

  it("does not clean a reserved blob adopted by another Post", async () => {
    const { source, files, media } = withMedia();
    const key = restoredMediaKey("task-adopted", "17", media);
    await storage.binding.exec(
      "CREATE TRIGGER archive_pause BEFORE UPDATE OF status ON posts WHEN NEW.status='published' BEGIN SELECT RAISE(ABORT,'pause import'); END",
    );
    await expect(
      restoreNativePost(
        env,
        files,
        source,
        source.posts[0],
        "task-adopted",
        "17",
        "en",
      ),
    ).rejects.toThrow("pause import");
    await storage.db.insert(PostsTable).values({
      title: "Adopted",
      slug: "adopted",
      authorId: "author",
      contentJson: body(`/images/${key}`),
    });
    await cleanupIncompleteImports(env, "task-adopted");
    expect(objects.has(key)).toBe(true);
    expect(env.R2.delete).not.toHaveBeenCalled();
    expect(await rows("SELECT slug FROM posts")).toEqual([{ slug: "adopted" }]);
  });
});

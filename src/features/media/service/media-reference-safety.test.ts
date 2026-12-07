import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as Discord from "@/features/image-hosting/channels/discord";
import * as Telegram from "@/features/image-hosting/channels/telegram";
import * as WebDav from "@/features/image-hosting/channels/webdav";
import { MediaDeletionLedgerTable } from "@/lib/db/schema/media-references.table";
import { PostsTable } from "@/lib/db/schema/posts.table";
import { err, ok } from "@/lib/errors";
import { createNodeD1 } from "../../../../tests/node-d1";
import * as Media from "../data/media.data";
import * as Refs from "../data/media-references.data";
import { collectMediaReferenceRows } from "../utils/media-references";
import * as Cleanup from "./media-cleanup.service";

vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(),
}));

let storage: ReturnType<typeof createNodeD1>;
const origins = ["https://site.test"];
const url = "/images/protected.png";
function context() {
  return {
    db: storage.db,
    env: {
      DOMAIN: origins[0],
      R2: {
        head: vi.fn(async () => ({ version: "v1" })),
        delete: vi.fn(async () => {}),
      },
    },
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof Cleanup.executeMediaCleanup>[0];
}
function run(query: string, ...params: unknown[]) {
  return storage.binding
    .prepare(query)
    .bind(...params)
    .run();
}
async function seed(provider = "r2", key = "protected.png", reference = url) {
  return Media.insertMedia(storage.db, {
    provider,
    providerIdentity: await Cleanup.mediaProviderIdentity(
      context().env,
      provider,
      await ConfigService.getSystemConfig(context()),
    ),
    key,
    url: reference,
    fileName: key,
    mimeType: "image/png",
    sizeInBytes: 1,
  });
}
function batch(statements: BatchItem<"sqlite">[]) {
  const [first, ...rest] = statements;
  if (!first) throw new Error("Expected a non-empty test batch");
  return storage.db.batch([first, ...rest]);
}
function fixtureConfig() {
  const original = structuredClone(DEFAULT_CONFIG);
  return { ...original, imageHosting: { ...original.imageHosting } };
}
async function post() {
  await run(
    "INSERT INTO posts(id,title,slug,save_token) VALUES(1,'Post','post','initial')",
  );
}
function reserve(key = "protected.png", provider = "r2", reference = url) {
  return Refs.reserveMediaDeletion(storage.db, {
    provider,
    key,
    url: reference,
    version: "v1",
    ownOrigins: origins,
  });
}
async function writePost(
  documents: unknown[],
  content: string,
  guard = sql`EXISTS (SELECT 1 FROM posts WHERE id = 1)`,
) {
  const prepared = await Refs.buildMediaReferenceWrite(storage.db, {
    sourceType: "post",
    sourceId: "1",
    documents,
    guard,
    ownOrigins: origins,
  });
  return batch([
    ...prepared.statements,
    storage.db
      .update(PostsTable)
      .set({ summary: content })
      .where(and(guard, ...prepared.guards))
      .returning({ id: PostsTable.id }),
  ]);
}
beforeEach(() => {
  storage = createNodeD1();
  vi.mocked(ConfigService.getSystemConfig).mockResolvedValue(DEFAULT_CONFIG);
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("media references against the full migrated SQLite schema", () => {
  const sourceCases: Array<[string, string, unknown[]]> = [
    [
      "draft",
      "UPDATE posts SET content_json=? WHERE id=1",
      [JSON.stringify({ type: "image", attrs: { src: url } })],
    ],
    [
      "public body",
      "UPDATE posts SET public_content_json=? WHERE id=1",
      [JSON.stringify({ src: url })],
    ],
    [
      "public snapshot",
      "UPDATE posts SET public_snapshot_json=? WHERE id=1",
      [JSON.stringify({ title: `[cover](${url})` })],
    ],
    [
      "revision",
      "INSERT INTO post_revisions(post_id,snapshot_hash,snapshot_json) VALUES(1,'history',?)",
      [JSON.stringify({ contentJson: { src: url } })],
    ],
    [
      "moment body",
      "INSERT INTO moments(content) VALUES(?)",
      [`![image](${url})`],
    ],
    [
      "moment images",
      "INSERT INTO moments(content,images) VALUES('Moment',?)",
      [JSON.stringify([url])],
    ],
    [
      "moment video",
      "INSERT INTO moments(content,video_url) VALUES('Moment',?)",
      [url],
    ],
    [
      "config",
      "INSERT INTO system_config(config_json) VALUES(?)",
      [JSON.stringify({ appearance: { background: url } })],
    ],
    [
      "avatar",
      "INSERT INTO user(id,name,email,image) VALUES('u','User','user@test.invalid',?)",
      [url],
    ],
    [
      "about",
      "INSERT INTO about_article(title,markdown) VALUES('About',?)",
      [`[cover](${url})`],
    ],
  ];
  it("reads every reference source in one batch without D1 compound SELECTs", async () => {
    await post();
    for (const [, query, values] of sourceCases) await run(query, ...values);
    await run(
      "INSERT INTO task_progress(task_id,type,progress_json) VALUES('receipt','import-checkpoint',?)",
      JSON.stringify({
        phase: "committing",
        postId: 1,
        saveToken: "initial",
        authorId: null,
        mediaKeys: ["receipt-only.png"],
      }),
    );
    await Refs.prepareAvatarReferenceWrite(
      storage.db,
      "pending-user",
      "/images/proposal.png",
      origins,
    );
    const prepareSpy = vi.spyOn(storage.binding, "prepare");
    const batchSpy = vi.spyOn(storage.binding, "batch");

    const sources = await Refs.readMediaReferenceSources(storage.db);

    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy.mock.calls[0][0]).toHaveLength(8);
    for (const [query] of prepareSpy.mock.calls)
      expect(query).not.toMatch(/\bUNION\b/i);
    expect(new Set(sources.map((source) => source.sourceType))).toEqual(
      new Set([
        "post",
        "revision",
        "moment",
        "config",
        "avatar",
        "about",
        "avatar-proposal",
      ]),
    );
    expect(sources).toEqual(
      expect.arrayContaining([
        {
          sourceType: "post",
          sourceId: "1",
          documents: ["/images/receipt-only.png"],
        },
        {
          sourceType: "avatar-proposal",
          sourceId: "pending-user",
          documents: ["/images/proposal.png"],
        },
      ]),
    );
    expect(
      sources.filter((source) => source.sourceType === "post"),
    ).toHaveLength(2);
  });

  it.each(
    sourceCases,
  )("protects %s even with no legacy post_media relation", async (_name, query, values) => {
    await seed();
    await post();
    await run(query, ...values);
    expect(
      await Refs.getMediaReferenceKeys(
        storage.db,
        ["protected.png"],
        "r2",
        origins,
      ),
    ).toEqual(["protected.png"]);
    expect(await reserve()).toEqual({ reason: "MEDIA_IN_USE" });
    expect(
      (
        await Media.getMediaList(storage.db, {
          unusedOnly: true,
          ownOrigins: origins,
        })
      ).items,
    ).toEqual([]);
    expect(await storage.db.select().from(MediaDeletionLedgerTable)).toEqual(
      [],
    );
  });

  it("keeps provider identities separate and protects direct aliases on both owners", async () => {
    await seed("r2", "same.png", "/images/same.png");
    await post();
    await run(
      "UPDATE posts SET summary=? WHERE id=1",
      "/media/file/s3/same.png",
    );
    expect(
      await Refs.getMediaReferenceKeys(storage.db, ["same.png"], "r2", origins),
    ).toEqual([]);
    expect(
      await Refs.getMediaReferenceKeys(storage.db, ["same.png"], "s3", origins),
    ).toEqual(["same.png"]);
    const rows = collectMediaReferenceRows(
      ["https://cdn.test/shared.png"],
      [
        { provider: "r2", key: "same.png", url: "https://cdn.test/shared.png" },
        { provider: "s3", key: "same.png", url: "https://cdn.test/shared.png" },
      ],
      origins,
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: "r2", key: "same.png" }),
        expect.objectContaining({ provider: "s3", key: "same.png" }),
      ]),
    );
  });

  it("lets a saved reference win and prevents a later reservation", async () => {
    await post();
    const result = await writePost([url], url);
    expect(result.at(-1)).toEqual([{ id: 1 }]);
    expect(await reserve()).toEqual({ reason: "MEDIA_IN_USE" });
  });

  it("lets a reservation win over a prepared save and rejects legacy raw writers", async () => {
    await post();
    const pending = await Refs.buildMediaReferenceWrite(storage.db, {
      sourceType: "post",
      sourceId: "1",
      documents: [url],
      guard: sql`EXISTS (SELECT 1 FROM posts WHERE id = 1)`,
      ownOrigins: origins,
    });
    expect((await reserve()).reservation).toBeDefined();
    const results = await batch([
      ...pending.statements,
      storage.db
        .update(PostsTable)
        .set({ summary: url })
        .where(and(eq(PostsTable.id, 1), ...pending.guards))
        .returning({ id: PostsTable.id }),
    ]);
    expect(results.at(-1)).toEqual([]);
    await expect(
      run("UPDATE posts SET summary=? WHERE id=1", url),
    ).rejects.toThrow("MEDIA_REFERENCE_WRITE_REQUIRED");
    expect(
      (await writePost(["/images/safe.png"], "/images/safe.png")).at(-1),
    ).toEqual([{ id: 1 }]);
  });

  it("never turns a full-scan marker into stale source-write authorization", async () => {
    await post();
    await run("UPDATE posts SET summary=? WHERE id=1", "/images/safe.png");
    await Refs.refreshMediaReferences(storage.db, origins);
    expect((await reserve()).reservation).toBeDefined();
    await expect(
      run("UPDATE posts SET title='Changed' WHERE id=1"),
    ).rejects.toThrow("MEDIA_REFERENCE_WRITE_REQUIRED");
  });

  it("rolls source and reference markers back together after a source failure", async () => {
    await post();
    await run("INSERT INTO posts(id,title,slug) VALUES(2,'Other','other')");
    const pending = await Refs.buildMediaReferenceWrite(storage.db, {
      sourceType: "post",
      sourceId: "1",
      documents: [url],
      guard: sql`EXISTS (SELECT 1 FROM posts WHERE id = 1)`,
      ownOrigins: origins,
    });
    await expect(
      batch([
        ...pending.statements,
        storage.db
          .update(PostsTable)
          .set({ summary: url, slug: "other" })
          .where(eq(PostsTable.id, 1)),
      ]),
    ).rejects.toThrow();
    expect(
      await Refs.getMediaReferenceKeys(
        storage.db,
        ["protected.png"],
        "r2",
        origins,
      ),
    ).toEqual([]);
    expect(
      await storage.db.all(
        sql`SELECT * FROM media_reference_sources WHERE source_type='post' AND source_id='1'`,
      ),
    ).toEqual([]);
  });

  it("retries a source scan when an epoch changes before its transaction", async () => {
    await post();
    const original = storage.binding.batch.bind(storage.binding);
    let raced = false;
    vi.spyOn(storage.binding, "batch").mockImplementation(
      async (statements) => {
        if (!raced) {
          raced = true;
          await run("UPDATE posts SET summary=? WHERE id=1", url);
        }
        return original(statements);
      },
    );
    expect(await reserve()).toEqual({ reason: "MEDIA_IN_USE" });
    expect(raced).toBe(true);
  });

  it("pins avatar proposals before INSERT and transfers them to the new user", async () => {
    expect(
      await Refs.prepareAvatarReferenceWrite(
        storage.db,
        "new-user",
        url,
        origins,
      ),
    ).toBe(true);
    expect(await reserve()).toEqual({ reason: "MEDIA_IN_USE" });
    await run(
      "INSERT INTO user(id,name,email,image) VALUES('new-user','New','new@test.invalid',?)",
      url,
    );
    expect(
      await storage.db.all(
        sql`SELECT provider,key FROM media_references WHERE source_type='avatar-proposal'`,
      ),
    ).toEqual([]);
    expect(
      await storage.db.all(
        sql`SELECT provider,key FROM media_references WHERE source_type='avatar'`,
      ),
    ).toEqual(
      expect.arrayContaining([{ provider: "r2", key: "protected.png" }]),
    );
  });

  it("can clear a stale avatar without repinning the old tombstoned URL", async () => {
    await run(
      "INSERT INTO user(id,name,email,image) VALUES('u','User','user@test.invalid',?)",
      url,
    );
    // Legacy inconsistent state is deliberately constructed; normal reservation rejects this.
    await run(
      "INSERT INTO media_deletion_ledger(provider,key,object_key,url,state) VALUES('r2','protected.png','protected.png',?,'done')",
      url,
    );
    expect(
      await Refs.prepareAvatarReferenceWrite(storage.db, "u", null, origins),
    ).toBe(true);
    await run("UPDATE user SET image=NULL WHERE id='u'");
    expect(
      await Refs.getMediaReferenceKeys(
        storage.db,
        ["protected.png"],
        "r2",
        origins,
      ),
    ).toEqual([]);
  });

  it("pins import-receipt-only assets until the exact reservation owner is rolled back", async () => {
    await post();
    const receipt = {
      phase: "reserved",
      postId: 1,
      saveToken: "initial",
      authorId: null,
      mediaKeys: ["protected.png"],
    };
    await run(
      "INSERT INTO task_progress(task_id,type,progress_json) VALUES('receipt','import-checkpoint',?)",
      JSON.stringify(receipt),
    );
    expect(await reserve()).toEqual({ reason: "MEDIA_IN_USE" });
    await run(
      "UPDATE task_progress SET progress_json=? WHERE task_id='receipt'",
      JSON.stringify({ ...receipt, phase: "rolledback" }),
    );
    expect((await reserve()).reservation).toBeDefined();
    await expect(
      run(
        "UPDATE task_progress SET progress_json=? WHERE task_id='receipt'",
        JSON.stringify(receipt),
      ),
    ).rejects.toThrow("MEDIA_DELETE_RESERVED");
  });

  it("does not pin stale import receipts after the post ownership token changes", async () => {
    await post();
    await run(
      "INSERT INTO task_progress(task_id,type,progress_json) VALUES('receipt','import-checkpoint',?)",
      JSON.stringify({
        phase: "reserved",
        postId: 1,
        saveToken: "stale",
        authorId: null,
        mediaKeys: ["protected.png"],
      }),
    );
    expect((await reserve()).reservation).toBeDefined();
  });

  it("checks a provider identity change even if the rest of the source row is unchanged", async () => {
    const media = await seed();
    await run(
      "UPDATE media SET provider_identity='new-owner' WHERE id=?",
      media.id,
    );
    expect(
      await Media.updateMediaPathIfUnchanged(storage.db, media, {
        key: "new.png",
        url: "/images/new.png",
        fileName: media.fileName,
      }),
    ).toBe(false);
  });

  it("invalidates an earlier source marker after a different source writes in the same batch", async () => {
    await post();
    expect((await reserve()).reservation).toBeDefined();
    const prepared = await Refs.buildMediaReferenceWrite(storage.db, {
      sourceType: "post",
      sourceId: "1",
      documents: ["/images/safe.png"],
      guard: sql`EXISTS (SELECT 1 FROM posts WHERE id=1)`,
      ownOrigins: origins,
    });
    await expect(
      batch([
        ...prepared.statements,
        storage.db.insert(PostsTable).values({ title: "Other", slug: "other" }),
        storage.db
          .update(PostsTable)
          .set({ summary: "/images/safe.png" })
          .where(eq(PostsTable.id, 1)),
      ]),
    ).rejects.toThrow();
    expect(
      (
        await storage.db
          .select()
          .from(PostsTable)
          .where(eq(PostsTable.id, 1))
          .get()
      )?.summary,
    ).toBeNull();
  });

  it("keeps moved destination associations usable while old identities remain tombstoned", async () => {
    const source = await seed();
    await post();
    const result = await Refs.reserveMediaDeletion(storage.db, {
      provider: "r2",
      key: source.key,
      url: source.url,
      mediaId: source.id,
      operation: "move",
      targetKey: "new.png",
      targetUrl: "/images/new.png",
      sourceGuard: Cleanup.mediaSourceGuard(source, source.key),
    });
    expect(result.reservation).toBeDefined();
    expect(
      await Media.updateMediaPathIfUnchanged(storage.db, source, {
        key: "new.png",
        url: "/images/new.png",
        fileName: source.fileName,
      }),
    ).toBe(true);
    await run(
      "INSERT INTO post_media(post_id,media_id) VALUES(1,?)",
      source.id,
    );
    await expect(
      run(
        "INSERT INTO media(provider,key,url,file_name,mime_type,size_in_bytes) VALUES('r2','protected.png',?,'protected.png','image/png',1)",
        url,
      ),
    ).rejects.toThrow("MEDIA_DELETE_RESERVED");
    expect(
      await Refs.getMediaReferenceKeys(storage.db, ["new.png"], "r2", origins),
    ).toEqual(["new.png"]);
  });
});

describe("durable remote cleanup identity and retries", () => {
  it("does not retarget a failed R2 cleanup when the remote object version changes", async () => {
    const media = await seed();
    const ctx = context();
    const result = await Cleanup.reserveMediaCleanup(ctx, {
      provider: "r2",
      key: media.key,
      url: media.url,
      media,
    });
    expect(result.error).toBeNull();
    const reservation = result.data!;
    vi.mocked(ctx.env.R2.delete).mockRejectedValueOnce(
      new Error("network failed"),
    );
    expect(
      (await Cleanup.executeMediaCleanup(ctx, reservation)).error?.reason,
    ).toBe("MEDIA_REMOTE_DELETE_FAILED");
    let ledger = (await Refs.getMediaDeletion(storage.db, "r2", media.key))!;
    expect(ledger).toMatchObject({
      state: "blocked",
      attempts: 1,
      version: "v1",
    });
    vi.mocked(ctx.env.R2.head).mockResolvedValue({ version: "v2" } as R2Object);
    expect((await Cleanup.executeMediaCleanup(ctx, ledger)).error?.reason).toBe(
      "MEDIA_REMOTE_CHANGED",
    );
    expect(ctx.env.R2.delete).toHaveBeenCalledTimes(1);
    vi.mocked(ctx.env.R2.head).mockResolvedValue({ version: "v1" } as R2Object);
    expect((await Cleanup.executeMediaCleanup(ctx, ledger)).error).toBeNull();
    ledger = (await Refs.getMediaDeletion(storage.db, "r2", media.key))!;
    expect(ledger).toMatchObject({ state: "done", attempts: 3 });
    expect(await Media.getMediaByKey(storage.db, media.key)).toBeUndefined();
    expect((await Cleanup.executeMediaCleanup(ctx, ledger)).error).toBeNull();
    expect(ctx.env.R2.delete).toHaveBeenCalledTimes(2);
  });

  it("does not turn a versionless copied source into a deletion by probing a new version", async () => {
    const media = await seed();
    const ctx = context();
    const result = await Cleanup.reserveMediaCleanup(ctx, {
      provider: "r2",
      key: media.key,
      url: media.url,
      media,
      operation: "move",
      targetKey: "new.png",
      targetUrl: "/images/new.png",
    });
    expect(result.error).toBeNull();
    expect(result.data?.version).toBeNull();
    expect(ctx.env.R2.head).not.toHaveBeenCalled();
    expect(
      (await Cleanup.executeMediaCleanup(ctx, result.data!)).error?.reason,
    ).toBe("MEDIA_REMOTE_VERSION_UNPROVEN");
    expect(ctx.env.R2.delete).not.toHaveBeenCalled();
  });

  it("refuses a copy captured under an earlier provider scope before creating a tombstone", async () => {
    const media = await seed();
    const ctx = context();
    const expectedRemoteIdentity = await Cleanup.mediaProviderIdentity(
      ctx.env,
      "r2",
    );
    ctx.env.DOMAIN = "https://replacement.test";
    const result = await Cleanup.reserveMediaCleanup(ctx, {
      provider: "r2",
      key: media.key,
      url: media.url,
      media,
      operation: "move",
      targetKey: "new.png",
      targetUrl: "/images/new.png",
      version: "v1",
      expectedRemoteIdentity,
    });
    expect(result.error?.reason).toBe("MEDIA_PROVIDER_CHANGED");
    expect(
      await Refs.getMediaDeletion(storage.db, "r2", media.key),
    ).toBeUndefined();
    expect(ctx.env.R2.delete).not.toHaveBeenCalled();
  });

  it("never probes a new version when a delete reservation was created without one", async () => {
    const media = await seed();
    const ctx = context();
    vi.mocked(ctx.env.R2.head).mockResolvedValue({} as R2Object);
    const first = await Cleanup.reserveMediaCleanup(ctx, {
      provider: "r2",
      key: media.key,
      url: media.url,
      media,
    });
    expect(first.data?.version).toBeNull();
    vi.mocked(ctx.env.R2.head).mockResolvedValue({
      version: "new-owner",
    } as R2Object);
    const retried = await Cleanup.reserveMediaCleanup(ctx, {
      provider: "r2",
      key: media.key,
      url: media.url,
      media,
    });
    expect(retried.data?.version).toBeNull();
    expect(ctx.env.R2.head).toHaveBeenCalledTimes(1);
    expect(
      (await Cleanup.executeMediaCleanup(ctx, retried.data!)).error?.reason,
    ).toBe("MEDIA_REMOTE_VERSION_UNPROVEN");
    expect(ctx.env.R2.delete).not.toHaveBeenCalled();
  });

  it("refuses changed provider scope on retry", async () => {
    const media = await seed();
    const ctx = context();
    const result = await Cleanup.reserveMediaCleanup(ctx, {
      provider: "r2",
      key: media.key,
      url: media.url,
      media,
    });
    ctx.env.DOMAIN = "https://replacement.test";
    expect(
      (await Cleanup.executeMediaCleanup(ctx, result.data!)).error?.reason,
    ).toBe("MEDIA_PROVIDER_CHANGED");
    expect(ctx.env.R2.delete).not.toHaveBeenCalled();
  });

  it.each([
    "telegram",
    "discord",
  ])("keeps registered unique %s delete support", async (provider) => {
    const config = fixtureConfig();
    config.imageHosting.telegram = {
      botToken: "fixture-token",
      chatId: "fixture-chat",
      proxyUrl: "",
    };
    config.imageHosting.discord = {
      botToken: "fixture-token",
      channelId: "fixture-channel",
      proxyUrl: "",
    };
    vi.mocked(ConfigService.getSystemConfig).mockResolvedValue(config);
    const key = provider === "telegram" ? "00042:file_A" : "00042:0";
    const media = await seed(
      provider,
      key,
      `/media/file/${provider}/${encodeURIComponent(key)}`,
    );
    const remove =
      provider === "telegram"
        ? vi.spyOn(Telegram, "deleteTelegramMessage")
        : vi.spyOn(Discord, "deleteDiscordMessage");
    remove.mockResolvedValue(ok({ success: true }));
    const ctx = context();
    const result = await Cleanup.reserveMediaCleanup(ctx, {
      provider,
      key,
      url: media.url,
      media,
    });
    expect(result.error).toBeNull();
    expect(result.data?.messageId).toBe("42");
    expect(
      (await Cleanup.executeMediaCleanup(ctx, result.data!)).error,
    ).toBeNull();
    expect(remove).toHaveBeenCalledWith(expect.anything(), "42");
    const other = provider === "telegram" ? "42:different_file" : "42:1";
    await expect(
      run(
        "INSERT INTO media(provider,key,url,file_name,mime_type,size_in_bytes) VALUES(?,?,?,?,'image/png',1)",
        provider,
        other,
        `/media/file/${provider}/${encodeURIComponent(other)}`,
        other,
      ),
    ).rejects.toThrow("MEDIA_DELETE_RESERVED");
    expect(
      (await Refs.getMediaDeletion(storage.db, provider, key))?.state,
    ).toBe("done");
  });

  it.each([
    "telegram",
    "discord",
  ])("rejects unregistered or ambiguous %s message cleanup", async (provider) => {
    const config = fixtureConfig();
    config.imageHosting.telegram = {
      botToken: "fixture-token",
      chatId: "fixture-chat",
      proxyUrl: "",
    };
    config.imageHosting.discord = {
      botToken: "fixture-token",
      channelId: "fixture-channel",
      proxyUrl: "",
    };
    vi.mocked(ConfigService.getSystemConfig).mockResolvedValue(config);
    const ctx = context();
    const key = provider === "telegram" ? "42:file_A" : "42:0";
    expect(
      (
        await Cleanup.reserveMediaCleanup(ctx, {
          provider,
          key,
          url: `/media/file/${provider}/${key}`,
        })
      ).error?.reason,
    ).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
    const media = await seed(provider, key);
    await seed(provider, provider === "telegram" ? "42:file_B" : "42:1");
    expect(
      (
        await Cleanup.reserveMediaCleanup(ctx, {
          provider,
          key,
          url: media.url,
          media,
        })
      ).error?.reason,
    ).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
  });

  it("pins Telegram message siblings referenced through encoded local proxy URLs", async () => {
    await post();
    await run(
      "UPDATE posts SET summary=? WHERE id=1",
      "/media/file/telegram/00042%3Aother_file",
    );
    expect(
      await reserve(
        "42:file_A",
        "telegram",
        "/media/file/telegram/42%3Afile_A",
      ),
    ).toEqual({ reason: "MEDIA_IN_USE" });
  });

  it("keeps WebDAV cleanup conditional and preserves the ledger on partial failure", async () => {
    const config = fixtureConfig();
    config.imageHosting.webdav = {
      baseUrl: "https://dav.test/root",
      username: "fixture",
      password: "fixture",
      publicUrl: "",
    };
    vi.mocked(ConfigService.getSystemConfig).mockResolvedValue(config);
    const media = await seed(
      "webdav",
      "asset.png",
      "https://dav.test/root/asset.png",
    );
    const fetch = vi.fn(
      async () => new Response(null, { headers: { etag: '"v1"' } }),
    );
    vi.stubGlobal("fetch", fetch);
    const remove = vi
      .spyOn(WebDav, "deleteWebDavPaths")
      .mockResolvedValueOnce(
        err({ reason: "WEBDAV_DELETE_FAILED", message: "fixture failure" }),
      )
      .mockResolvedValue(ok({ deleted: 1, failed: [] }));
    const ctx = context();
    const reservation = (
      await Cleanup.reserveMediaCleanup(ctx, {
        provider: "webdav",
        key: media.key,
        url: media.url,
        media,
      })
    ).data!;
    expect(reservation.version).toBe('"v1"');
    expect(
      (await Cleanup.executeMediaCleanup(ctx, reservation)).error?.reason,
    ).toBe("MEDIA_REMOTE_DELETE_FAILED");
    expect(
      (await Cleanup.executeMediaCleanup(ctx, reservation)).error,
    ).toBeNull();
    expect(remove).toHaveBeenLastCalledWith(
      config.imageHosting.webdav,
      [media.key],
      '"v1"',
    );
  });
});

import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { getByID } from "@orama/orama";
import type { JSONContent } from "@tiptap/react";
import { eq } from "drizzle-orm";
import {
  createAdminTestContext,
  createMockSession,
  seedUser,
  waitForBackgroundTasks,
} from "tests/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as AiService from "@/features/ai/ai.service";
import * as CacheService from "@/features/cache/cache.service";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as WebDav from "@/features/image-hosting/channels/webdav";
import * as MediaRepo from "@/features/media/data/media.data";
import * as MediaStorage from "@/features/media/data/media.storage";
import * as MediaService from "@/features/media/service/media.service";
import { mediaProviderIdentity } from "@/features/media/service/media-provider.service";
import { canReadPostMedia } from "@/features/media/service/post-media-access.service";
import { getOramaDb } from "@/features/search/model/store";
import * as Search from "@/features/search/service/search.service";
import * as SubscriptionService from "@/features/subscription/service/subscription.service";
import { PostMediaTable, PostsTable } from "@/lib/db/schema";
import { err, ok, unwrap } from "@/lib/errors";
import { getLinkedMediaKeys, syncPostMedia } from "./data/post-media.data";
import * as PostRepo from "./data/posts.data";
import * as PostService from "./services/posts.service";
import * as Content from "./utils/content";
import { isPublishDateDue } from "./utils/date";
import { PostProcessWorkflow } from "./workflows/post-process";
import { ScheduledPublishWorkflow } from "./workflows/scheduled-publish";

const body = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const image = (src: string): JSONContent => ({
  type: "doc",
  content: [{ type: "image", attrs: { src } }],
});
const runStep: WorkflowStep["do"] = (async (
  _name: string,
  configOrCallback: unknown,
  callback?: unknown,
) =>
  await (typeof configOrCallback === "function"
    ? (configOrCallback as () => Promise<unknown>)
    : (callback as () => Promise<unknown>))()) as WorkflowStep["do"];
const step = {
  do: runStep,
  sleepUntil: vi.fn(async () => undefined),
} as unknown as WorkflowStep;

describe("publication generations and provider integrity", () => {
  let ctx: ReturnType<typeof createAdminTestContext>;
  beforeEach(async () => {
    ctx = createAdminTestContext();
    await seedUser(ctx.db, ctx.session.user);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("https://dav.example/")) {
          if (init?.method !== "HEAD")
            throw new Error(
              `Unexpected WebDAV fixture request: ${init?.method} ${url}`,
            );
          // A collection exists until a test explicitly proves its absence.
          return new Response(null, {
            status: 200,
            headers: url.endsWith("/") ? {} : { ETag: '"source-etag"' },
          });
        }
        return Response.json({ success: true });
      }),
    );
    vi.spyOn(ConfigService, "getSystemConfig").mockResolvedValue({
      ...DEFAULT_CONFIG,
      imageHosting: {
        ...DEFAULT_CONFIG.imageHosting,
        webdav: {
          baseUrl: "https://dav.example",
          username: "a",
          password: "b",
          publicUrl: "https://dav.example",
          createDirectory: true,
        },
      },
    });
  });
  async function published(
    content: JSONContent | null = body("PublicMarker"),
    summary = "summary",
  ) {
    const { id } = await PostService.createEmptyPost(ctx);
    const saved = await PostRepo.updatePost(ctx.db, id, {
      title: "PublicMarker",
      slug: `post-${crypto.randomUUID()}`,
      status: "published",
      summary,
      contentJson: content,
      publishedAt: new Date(),
    });
    expect(saved).not.toBeNull();
    unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id,
        status: "published",
        clientToday: "1900-01-01",
      }),
    );
    return (await PostRepo.findPostById(ctx.db, id))!;
  }
  const process = (payload: PostProcessWorkflowParams) =>
    Object.assign(Object.create(PostProcessWorkflow.prototype), {
      env: ctx.env,
      ctx: ctx.executionCtx,
    }).run({ payload } as WorkflowEvent<PostProcessWorkflowParams>, step);

  it("commits the selected public body before invalidating and ignores clientToday", async () => {
    const observed: boolean[] = [];
    vi.spyOn(CacheService, "bumpVersion").mockImplementation(async () => {
      const rows = await ctx.db.select().from(PostsTable);
      observed.push(rows.every((row) => row.publicContentJson !== null));
      return undefined;
    });
    const post = await published();
    expect(observed).not.toContain(false);
    expect(ctx.env.POST_PROCESS_WORKFLOW.create).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          generation: post.publicationGeneration,
          isFuturePost: false,
        }),
      }),
    );
  });

  it("keeps later editable text out of snapshot processing, rebuild and snippets", async () => {
    const post = await published();
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: body("UNPUBLISHED_EDIT_MARKER"),
    });
    await process({
      postId: post.id,
      isPublished: true,
      generation: post.publicationGeneration,
    });
    await Search.rebuildIndex(ctx);
    const indexed = getByID(await getOramaDb(ctx.env), String(post.id));
    expect(indexed?.content).toContain("PublicMarker");
    expect(indexed?.content).not.toContain("UNPUBLISHED_EDIT_MARKER");
    expect(
      await Search.search(ctx, {
        q: "UNPUBLISHED_EDIT_MARKER",
        limit: 10,
        v: "1",
      }),
    ).toEqual([]);
    expect(
      await Search.search(ctx, { q: "PublicMarker", limit: 10, v: "1" }),
    ).toHaveLength(1);
  });

  it("cannot let an old unpublish event erase a newer published document", async () => {
    const post = await published();
    await PostRepo.updatePost(ctx.db, post.id, { status: "draft" });
    const old = unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id: post.id,
        status: "draft",
        clientToday: "2000-01-01",
      }),
    );
    await PostRepo.updatePost(ctx.db, post.id, { status: "published" });
    const latest = unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id: post.id,
        status: "published",
        clientToday: "2000-01-01",
      }),
    );
    await Search.upsert(
      ctx,
      {
        id: post.id,
        title: post.title,
        slug: post.slug,
        contentJson: body("NewPublicMarker"),
      },
      { immediate: true, generation: latest.generation },
    );
    await process({
      postId: post.id,
      isPublished: false,
      generation: old.generation,
    });
    expect(
      getByID(await getOramaDb(ctx.env), String(post.id))?.generation,
    ).toBe(latest.generation);
    await Search.deleteIndex(
      ctx,
      { id: post.id },
      { immediate: true, generation: old.generation },
    );
    expect(
      getByID(await getOramaDb(ctx.env), String(post.id))?.generation,
    ).toBe(latest.generation);
  });

  it("rejects a stale snapshot commit and legacy work on a newer generation", async () => {
    const post = await published();
    unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id: post.id,
        status: "published",
        clientToday: "2000-01-01",
      }),
    );
    expect(
      await PostRepo.updatePublicContentSnapshot(
        ctx.db,
        post.id,
        body("STALE"),
        "old",
        { generation: post.publicationGeneration },
      ),
    ).toBeNull();
    await process({ postId: post.id, isPublished: false });
    expect(
      (await PostRepo.findPostById(ctx.db, post.id))?.publicContentJson,
    ).not.toEqual(body("STALE"));
  });

  it("does not overwrite a manual summary after an AI completion is delayed", async () => {
    const post = await published(body("word ".repeat(50)), "");
    let complete!: (value: { summary: string }) => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.spyOn(AiService, "summarizeText").mockImplementation(async () => {
      started();
      return await new Promise((resolve) => {
        complete = resolve;
      });
    });
    const pending = PostService.generateSummaryByPostId({
      context: ctx,
      postId: post.id,
      generation: post.publicationGeneration,
    });
    await began;
    await PostRepo.updatePost(ctx.db, post.id, { summary: "Manual summary" });
    unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id: post.id,
        status: "published",
        clientToday: "2000-01-01",
      }),
    );
    complete({ summary: "Late AI summary" });
    await pending;
    expect((await PostRepo.findPostById(ctx.db, post.id))?.summary).toBe(
      "Manual summary",
    );
    expect(
      (await PostRepo.findPublishedSnapshotById(ctx.db, post.id))?.summary,
    ).toBe("Manual summary");
  });

  it("treats UTC-noon as due on the selected day and ignores stale schedule dates", async () => {
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    expect(
      isPublishDateDue(
        noon,
        new Date(`${noon.toISOString().slice(0, 10)}T00:00:00Z`),
      ),
    ).toBe(true);
    const post = await published();
    const notify = vi.spyOn(SubscriptionService, "notifySubscribersOfNewPost");
    const index = vi.spyOn(Search, "upsert");
    const workflow = Object.assign(
      Object.create(ScheduledPublishWorkflow.prototype),
      { env: ctx.env, ctx: ctx.executionCtx },
    );
    const oldDate = new Date(Date.now() - 86400000).toISOString();
    await workflow.run(
      {
        payload: {
          postId: post.id,
          publishedAt: oldDate,
          generation: post.publicationGeneration,
        },
      } as WorkflowEvent<ScheduledPublishWorkflowParams>,
      step,
    );
    expect(step.sleepUntil).toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(index).not.toHaveBeenCalled();
  });

  it("protects published-only media after editor removal, including missing relation rows", async () => {
    const record = await MediaRepo.insertMedia(ctx.db, {
      provider: "r2",
      key: "public-only.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "/images/public-only.png",
    });
    const post = await published(image(record.url));
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: body("image removed from editor"),
    });
    await syncPostMedia(ctx.db, post.id, null);
    expect(await getLinkedMediaKeys(ctx.db, [record.key])).toContain(
      record.key,
    );
    await ctx.db
      .delete(PostMediaTable)
      .where(eq(PostMediaTable.postId, post.id));
    const remove = vi.spyOn(MediaStorage, "deleteFromR2");
    expect(
      (await MediaService.deleteImage(ctx, record.key)).error?.reason,
    ).toBe("MEDIA_IN_USE");
    expect(remove).not.toHaveBeenCalled();
  });

  it("reports the actual successful external keys when the first deletion fails", async () => {
    for (const key of ["first.png", "second.png"])
      await MediaRepo.insertMedia(ctx.db, {
        provider: "webdav",
        providerIdentity: await mediaProviderIdentity(
          ctx.env,
          "webdav",
          await ConfigService.getSystemConfig(ctx),
        ),
        key,
        fileName: key,
        mimeType: "image/png",
        sizeInBytes: 1,
        url: `https://dav.example/${key}`,
      });
    const remove = vi
      .spyOn(WebDav, "deleteWebDavPaths")
      .mockImplementation(async (_cfg, keys) =>
        keys[0] === "first.png"
          ? err({ reason: "WEBDAV_DELETE_FAILED", message: "network" })
          : ok({ deleted: 1, failed: [] }),
      );
    const result = await MediaService.deleteExternalFiles(ctx, {
      providerId: "webdav",
      keys: ["first.png", "second.png"],
    });
    expect(result.deletedKeys).toEqual(["second.png"]);
    expect(result.failedKeys).toEqual(["first.png"]);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      ["first.png"],
      '"source-etag"',
    );
    expect(remove).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      ["second.png"],
      '"source-etag"',
    );
    expect(await MediaRepo.getMediaByKey(ctx.db, "first.png")).toBeDefined();
    expect(await MediaRepo.getMediaByKey(ctx.db, "second.png")).toBeUndefined();
  });

  it("scopes prefix rewrites to R2 and keeps other-provider records untouched", async () => {
    for (const [provider, key] of [
      ["r2", "folder/native.png"],
      ["webdav", "folder/external.png"],
    ])
      await MediaRepo.insertMedia(ctx.db, {
        provider,
        key,
        fileName: key,
        mimeType: "image/png",
        sizeInBytes: 1,
        url: `/images/${key}`,
      });
    await MediaRepo.updateMediaKeyPrefix(ctx.db, "folder/", "renamed/");
    expect(
      await MediaRepo.getMediaByKey(ctx.db, "renamed/native.png"),
    ).toBeDefined();
    expect(
      await MediaRepo.getMediaByKey(ctx.db, "folder/external.png"),
    ).toBeDefined();
  });

  it("rejects legacy index hits that have no durable publication generation", async () => {
    const post = await published();
    await ctx.db
      .update(PostsTable)
      .set({ publicationGeneration: 0 })
      .where(eq(PostsTable.id, post.id));
    await Search.upsert(
      ctx,
      {
        id: post.id,
        title: post.title,
        slug: post.slug,
        contentJson: body("LEGACY_PRIVATE_MARKER"),
      },
      { immediate: true },
    );
    const indexed = getByID(await getOramaDb(ctx.env), String(post.id))!;
    Reflect.deleteProperty(indexed, "generation");
    expect(
      await Search.search(ctx, {
        q: "LEGACY_PRIVATE_MARKER",
        limit: 10,
        v: "1",
      }),
    ).toEqual([]);
    await Search.rebuildIndex(ctx);
    expect(
      await Search.search(ctx, { q: "PublicMarker", limit: 10, v: "1" }),
    ).toHaveLength(1);
  });

  it("never fills an empty public snapshot from a later editorial body", async () => {
    const post = await published(null);
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: body("UNPUBLISHED_EMPTY_MARKER"),
    });
    await process({
      postId: post.id,
      isPublished: true,
      generation: post.publicationGeneration,
    });
    const response = await PostService.findPostBySlug(ctx, { slug: post.slug });
    expect(response?.contentJson).toBeNull();
    expect(
      (await PostRepo.findPostById(ctx.db, post.id))?.publicContentJson,
    ).toBeNull();
    await Search.rebuildIndex(ctx);
    expect(getByID(await getOramaDb(ctx.env), String(post.id))?.content).toBe(
      "",
    );
    expect(
      await Search.search(ctx, {
        q: "UNPUBLISHED_EMPTY_MARKER",
        limit: 10,
        v: "1",
      }),
    ).toEqual([]);
  });

  it("does not expose an editable-only image when the public snapshot is null", async () => {
    const record = await MediaRepo.insertMedia(ctx.db, {
      provider: "r2",
      key: "draft-only.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "/images/draft-only.png",
    });
    const post = await published(null);
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: image(record.url),
    });
    expect(
      await canReadPostMedia(
        { db: ctx.db, env: ctx.env },
        { provider: "r2", key: record.key },
      ),
    ).toEqual({ allowed: false, associated: true });
    const list = await PostRepo.getPosts(ctx.db, { publicOnly: true });
    expect(list.find((row) => row.id === post.id)?.coverImage).toBeNull();
  });

  it.each([
    "publishedAt",
    "authorId",
  ] as const)("rejects publication when %s changes after the owner read", async (field) => {
    const post = await published();
    await seedUser(ctx.db, {
      id: "new-owner",
      name: "New Owner",
      email: "new-owner@example.com",
      role: "admin",
    });
    const update =
      field === "publishedAt"
        ? { publishedAt: new Date("2030-01-01T12:00:00Z") }
        : { authorId: "new-owner" };
    await PostRepo.updatePost(ctx.db, post.id, update);
    expect(await PostRepo.beginPublication(ctx.db, post)).toBeNull();
    const latest = await PostRepo.findPostById(ctx.db, post.id);
    expect(latest?.publicationGeneration).toBe(post.publicationGeneration);
    expect(latest?.[field]).toEqual(update[field as keyof typeof update]);
  });

  it("does not let another admin start publication side effects", async () => {
    const post = await published();
    const session = createMockSession({
      user: {
        id: "different-admin",
        email: "different-admin@example.com",
        role: "admin",
      },
    });
    await seedUser(ctx.db, session.user);
    vi.mocked(ctx.env.POST_PROCESS_WORKFLOW.create).mockClear();
    const response = await PostService.startPostProcessWorkflow(
      { ...ctx, session },
      { id: post.id, status: "published", clientToday: "2000-01-01" },
    );
    expect(response.error?.reason).toBe("PERMISSION_DENIED");
    expect(ctx.env.POST_PROCESS_WORKFLOW.create).not.toHaveBeenCalled();
    expect(
      (await PostRepo.findPostById(ctx.db, post.id))?.publicationGeneration,
    ).toBe(post.publicationGeneration);
  });

  it("rejects owner-sensitive writes after ownership is transferred", async () => {
    const post = await published();
    await seedUser(ctx.db, {
      id: "transferred-owner",
      name: "New Owner",
      email: "transferred@example.com",
      role: "admin",
    });
    await PostRepo.updatePost(ctx.db, post.id, {
      authorId: "transferred-owner",
    });
    const expected = {
      authorId: post.authorId,
      generation: post.publicationGeneration,
    };
    expect(
      await PostRepo.updatePost(
        ctx.db,
        post.id,
        { title: "UNAUTHORIZED" },
        expected,
      ),
    ).toBeNull();
    expect(
      await PostRepo.batchUpdatePostsStatus(
        ctx.db,
        [post.id],
        "draft",
        post.authorId!,
      ),
    ).toEqual([]);
    expect(await PostRepo.deletePost(ctx.db, post.id, expected)).toBe(false);
    expect((await PostRepo.findPostById(ctx.db, post.id))?.title).toBe(
      post.title,
    );
  });

  it("cannot commit delayed highlighting after a newer publication", async () => {
    const post = await published();
    let complete!: (value: JSONContent) => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.spyOn(Content, "highlightCodeBlocks").mockImplementationOnce(
      async () => {
        started();
        return await new Promise((resolve) => {
          complete = resolve;
        });
      },
    );
    const pending = process({
      postId: post.id,
      isPublished: true,
      generation: post.publicationGeneration,
    });
    await began;
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: body("NewestPublication"),
    });
    unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id: post.id,
        status: "published",
        clientToday: "2000-01-01",
      }),
    );
    complete(body("STALE_HIGHLIGHT"));
    await pending;
    expect(
      (await PostRepo.findPostById(ctx.db, post.id))?.publicContentJson,
    ).toEqual(body("NewestPublication"));
  });

  it("reads a republished body despite a failed global cache generation rotation", async () => {
    vi.spyOn(CacheService, "bumpVersion").mockResolvedValue(undefined);
    const post = await published(body("FirstPublication"));
    expect(
      (await PostService.findPostBySlug(ctx, { slug: post.slug }))?.contentJson,
    ).toEqual(body("FirstPublication"));
    await waitForBackgroundTasks(ctx.executionCtx);
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: body("SecondPublication"),
    });
    unwrap(
      await PostService.startPostProcessWorkflow(ctx, {
        id: post.id,
        status: "published",
        clientToday: "2000-01-01",
      }),
    );
    expect(
      (await PostService.findPostBySlug(ctx, { slug: post.slug }))?.contentJson,
    ).toEqual(body("SecondPublication"));
  });

  it("keeps the current editable image when an older media sync completes", async () => {
    const record = await MediaRepo.insertMedia(ctx.db, {
      provider: "r2",
      key: "current-edit.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "/images/current-edit.png",
    });
    const post = await published();
    await PostRepo.updatePost(ctx.db, post.id, {
      contentJson: image(record.url),
    });
    await syncPostMedia(ctx.db, post.id, body("old background save"));
    expect(await getLinkedMediaKeys(ctx.db, [record.key])).toEqual([
      record.key,
    ]);
  });

  it("protects published-only external media and rejects a mismatched provider", async () => {
    const record = await MediaRepo.insertMedia(ctx.db, {
      provider: "webdav",
      key: "folder/linked.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "https://dav.example/folder/linked.png",
    });
    const post = await published(image(record.url));
    await PostRepo.updatePost(ctx.db, post.id, { contentJson: null });
    await ctx.db
      .delete(PostMediaTable)
      .where(eq(PostMediaTable.postId, post.id));
    const remote = vi.spyOn(WebDav, "deleteWebDavPaths");
    const protectedResult = await MediaService.deleteExternalFiles(ctx, {
      providerId: "webdav",
      keys: [record.key],
    });
    expect(protectedResult.skippedKeys).toEqual([record.key]);
    const native = await MediaRepo.insertMedia(ctx.db, {
      provider: "r2",
      key: "native-only.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "/images/native-only.png",
    });
    expect(
      (
        await MediaService.deleteExternalFiles(ctx, {
          providerId: "webdav",
          keys: [native.key],
        })
      ).skippedKeys,
    ).toEqual([native.key]);
    expect(remote).not.toHaveBeenCalled();
  });

  it("scopes external folder rename to its provider and refuses linked contents", async () => {
    const external = await MediaRepo.insertMedia(ctx.db, {
      provider: "webdav",
      providerIdentity: await mediaProviderIdentity(
        ctx.env,
        "webdav",
        await ConfigService.getSystemConfig(ctx),
      ),
      key: "folder/external.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "https://dav.example/folder/external.png",
    });
    const native = await MediaRepo.insertMedia(ctx.db, {
      provider: "r2",
      key: "folder/native.png",
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "/images/folder/native.png",
    });
    vi.spyOn(WebDav, "listAllWebDavFilePaths").mockResolvedValue(
      ok([external.key]),
    );
    const sourceEtag = '"folder-source-etag"';
    const copy = vi
      .spyOn(WebDav, "copyWebDavObject")
      .mockImplementation(async () => {
        expect(await MediaRepo.getMediaByKey(ctx.db, external.key)).toEqual(
          external,
        );
        expect(
          await MediaRepo.getMediaByKey(ctx.db, "renamed/external.png"),
        ).toBeUndefined();
        return ok({ success: true, sourceEtag });
      });
    const remove = vi
      .spyOn(WebDav, "deleteWebDavPaths")
      .mockImplementation(async () => {
        expect(
          await MediaRepo.getMediaByKey(ctx.db, external.key),
        ).toBeUndefined();
        expect(
          await MediaRepo.getMediaByKey(ctx.db, "renamed/external.png"),
        ).toMatchObject({
          id: external.id,
          provider: "webdav",
          url: "https://dav.example/renamed/external.png",
        });
        return ok({ deleted: 1, failed: [] });
      });
    const move = vi
      .spyOn(WebDav, "moveWebDavObject")
      .mockResolvedValue(ok({ success: true }));
    const result = unwrap(
      await MediaService.renameFolder(ctx, {
        providerId: "webdav",
        key: "folder/",
        name: "renamed",
      }),
    );
    expect(result.key).toBe("renamed/");
    expect(
      "cleanupError" in result ? result.cleanupError : undefined,
    ).toBeUndefined();
    expect(copy).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      external.key,
      "renamed/external.png",
    );
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      [external.key],
      sourceEtag,
    );
    expect(move).not.toHaveBeenCalled();
    expect(await MediaRepo.getMediaByKey(ctx.db, native.key)).toBeDefined();
    expect(await MediaRepo.getMediaByKey(ctx.db, native.key)).toEqual(native);
    const renamed = (await MediaRepo.getMediaByKey(
      ctx.db,
      "renamed/external.png",
    ))!;
    const post = await published(image(renamed.url));
    await PostRepo.updatePost(ctx.db, post.id, { contentJson: null });
    vi.mocked(WebDav.listAllWebDavFilePaths).mockResolvedValue(
      ok([renamed.key]),
    );
    copy.mockClear();
    remove.mockClear();
    move.mockClear();
    expect(
      (
        await MediaService.renameFolder(ctx, {
          providerId: "webdav",
          key: "renamed/",
          name: "blocked",
        })
      ).error?.reason,
    ).toBe("MEDIA_IN_USE");
    expect(copy).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  });

  it("does not report a WebDAV folder deleted while its collection still exists", async () => {
    const key = "folder/free.png";
    await MediaRepo.insertMedia(ctx.db, {
      provider: "webdav",
      providerIdentity: await mediaProviderIdentity(
        ctx.env,
        "webdav",
        await ConfigService.getSystemConfig(ctx),
      ),
      key,
      fileName: "x",
      mimeType: "image/png",
      sizeInBytes: 1,
      url: "https://dav.example/" + key,
    });
    const list = vi
      .spyOn(WebDav, "listAllWebDavFilePaths")
      .mockResolvedValueOnce(ok([key]))
      .mockResolvedValueOnce(ok([]));
    const remove = vi
      .spyOn(WebDav, "deleteWebDavPaths")
      .mockResolvedValue(ok({ deleted: 1, failed: [] }));
    const result = await MediaService.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["folder/"],
      deletedFiles: 1,
      deletedFileKeys: [key],
      deletedFolders: 0,
      deletedFolderKeys: [],
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ baseUrl: "https://dav.example" }),
      [key],
      '"source-etag"',
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://dav.example/folder/",
      expect.objectContaining({ method: "HEAD" }),
    );
    expect(await MediaRepo.getMediaByKey(ctx.db, key)).toBeUndefined();
  });

  it.each([
    "returned error",
    "thrown rejection",
  ])("reports folder listing failures: %s", async (failure) => {
    const list = vi.spyOn(WebDav, "listAllWebDavFilePaths");
    if (failure === "returned error")
      list.mockResolvedValue(
        err({ reason: "WEBDAV_LIST_FAILED", message: "offline" }),
      );
    else list.mockRejectedValue(new Error("offline"));
    const remove = vi.spyOn(WebDav, "deleteWebDavPaths");
    const result = await MediaService.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["offline/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["offline/"],
      deletedFolders: 0,
      deletedFiles: 0,
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("reports folder marker deletion failures without claiming a deleted folder", async () => {
    const marker = await ctx.env.R2.put("marker/", "");
    const before = await ctx.env.R2.head("marker/");
    expect(before?.version).toBe(marker?.version);
    expect(before?.version).toBeTruthy();
    vi.spyOn(MediaStorage, "listAllKeys").mockResolvedValue(["marker/"]);
    const remove = vi
      .spyOn(ctx.env.R2, "delete")
      .mockRejectedValueOnce(new Error("marker retained"));
    const result = await MediaService.deleteFolders(ctx, {
      providerId: "r2",
      keys: ["marker/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["marker/"],
      deletedFolders: 0,
      deletedFolderKeys: [],
      deletedFiles: 0,
      deletedFileKeys: [],
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith("marker/");
    expect((await ctx.env.R2.head("marker/"))?.version).toBe(before?.version);
  });

  it.each([
    "listing error",
    "new child",
  ])("reports incomplete folder deletion after the final check: %s", async (failure) => {
    const list = vi
      .spyOn(WebDav, "listAllWebDavFilePaths")
      .mockImplementationOnce(async () => {
        if (failure === "new child")
          await MediaRepo.insertMedia(ctx.db, {
            provider: "webdav",
            key: "folder/new.png",
            fileName: "new.png",
            mimeType: "image/png",
            sizeInBytes: 1,
            url: "https://dav.example/folder/new.png",
          });
        return ok([]);
      })
      .mockResolvedValueOnce(
        failure === "listing error"
          ? err({ reason: "WEBDAV_LIST_FAILED", message: "offline" })
          : ok(["folder/new.png"]),
      );
    const remove = vi.spyOn(WebDav, "deleteWebDavPaths");
    const result = await MediaService.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["folder/"],
      deletedFolderKeys: [],
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1]).toEqual(list.mock.calls[0]);
    expect(remove).not.toHaveBeenCalled();
    if (failure === "new child")
      expect(
        await MediaRepo.getMediaByKey(ctx.db, "folder/new.png"),
      ).toBeDefined();
  });

  it("retains actual successful folder keys when another folder listing fails", async () => {
    vi.spyOn(WebDav, "listAllWebDavFilePaths").mockImplementation(
      async (_cfg, folder) =>
        folder === "failed"
          ? err({ reason: "WEBDAV_LIST_FAILED", message: "offline" })
          : ok([]),
    );
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (
        String(input) === "https://dav.example/done/" &&
        init?.method === "HEAD"
      )
        return new Response(null, { status: 404 });
      throw new Error(`Unexpected fixture request: ${init?.method} ${input}`);
    });
    const remove = vi.spyOn(WebDav, "deleteWebDavPaths");
    const result = await MediaService.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["done/", "failed/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["failed/"],
      deletedFolders: 1,
      deletedFolderKeys: ["done/"],
      deletedFileKeys: [],
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://dav.example/done/",
      expect.objectContaining({ method: "HEAD" }),
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it("reports folder child deletion failures while preserving actual successful keys", async () => {
    vi.spyOn(WebDav, "listAllWebDavFilePaths").mockResolvedValue(
      ok(["folder/failed.png", "folder/done.png"]),
    );
    const remove = vi
      .spyOn(WebDav, "deleteWebDavPaths")
      .mockImplementation(async (_cfg, keys) =>
        keys[0].endsWith("failed.png")
          ? err({ reason: "WEBDAV_DELETE_FAILED", message: "offline" })
          : ok({ deleted: 1, failed: [] }),
      );
    const result = await MediaService.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["folder/"],
      deletedFileKeys: ["folder/done.png"],
      deletedFiles: 1,
      skippedFiles: 1,
      deletedFolderKeys: [],
    });
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith(
      expect.anything(),
      ["folder/failed.png"],
      '"source-etag"',
    );
    expect(remove).toHaveBeenCalledWith(
      expect.anything(),
      ["folder/done.png"],
      '"source-etag"',
    );
  });
});

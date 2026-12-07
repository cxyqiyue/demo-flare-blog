import { eq } from "drizzle-orm";
import { createAdminTestContext, seedUser } from "tests/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as HF from "@/features/image-hosting/channels/huggingface";
import * as DAV from "@/features/image-hosting/channels/webdav";
import * as S3 from "@/features/image-hosting/s3/s3-upload";
import { MediaTable, PostMediaTable, PostsTable } from "@/lib/db/schema";
import { err, ok, unwrap } from "@/lib/errors";
import * as Repo from "./data/media.data";
import * as Storage from "./data/media.storage";
import * as Service from "./service/media.service";
import { mediaProviderIdentity } from "./service/media-provider.service";

const providers = ["r2", "s3", "huggingface", "webdav"] as const;
type Provider = (typeof providers)[number];
const config = {
  ...DEFAULT_CONFIG,
  imageHosting: {
    ...DEFAULT_CONFIG.imageHosting,
    s3: {
      ...DEFAULT_CONFIG.imageHosting?.s3,
      provider: "custom" as const,
      endpoint: "https://s3.example.com",
      bucket: "media",
      region: "us-east-1",
      accessKeyId: "test",
      secretAccessKey: "test",
      pathPrefix: "",
      publicUrl: "https://cdn.example.com",
    },
    huggingface: { token: "test", repo: "test/media" },
    webdav: {
      baseUrl: "https://dav.example.com",
      publicUrl: "https://dav-cdn.example.com",
      createDirectory: false,
    },
  },
};
function url(provider: Provider, key: string) {
  if (provider === "r2") return `/images/${key}`;
  if (provider === "s3") return `https://cdn.example.com/${key}`;
  if (provider === "huggingface")
    return `https://huggingface.co/datasets/test/media/resolve/main/${key}`;
  return `https://dav-cdn.example.com/${key}`;
}
const doc = (src: string) => ({
  type: "doc",
  content: [{ type: "image", attrs: { src } }],
});

/** Real local D1; remote byte maps are deterministic provider stubs, not live storage. */
describe("media path copy / D1 CAS / cleanup", () => {
  let ctx: ReturnType<typeof createAdminTestContext>;
  let objects: Record<Provider, Map<string, string>>;
  let events: string[];
  let afterCopy: (() => Promise<void>) | undefined;
  let copyFailure: "false" | "throw" | undefined;
  let deleteFailure: boolean;
  let revision: number;

  async function seed(provider: Provider, key = "old/a.png") {
    objects[provider].set(key, `source:${key}`);
    return Repo.insertMedia(ctx.db, {
      provider,
      providerIdentity: await mediaProviderIdentity(ctx.env, provider, config),
      key,
      url: url(provider, key),
      fileName: key.split("/").pop()!,
      mimeType: "image/png",
      sizeInBytes: 12,
    });
  }
  async function reference(
    media: Repo.Media,
    mode: "editable" | "snapshot" | "both" | "relation",
  ) {
    const [post] = await ctx.db
      .insert(PostsTable)
      .values({
        title: "Reference",
        slug: crypto.randomUUID(),
        authorId: ctx.session.user.id,
        contentJson:
          mode === "editable" || mode === "both" ? doc(media.url) : null,
        publicContentJson:
          mode === "snapshot" || mode === "both" ? doc(media.url) : null,
      })
      .returning();
    if (mode === "relation")
      await ctx.db
        .insert(PostMediaTable)
        .values({ postId: post.id, mediaId: media.id });
    return post;
  }
  function move(provider: Provider, key = "old/a.png") {
    return Service.moveMediaFile(ctx, {
      providerId: provider,
      key,
      targetFolder: "new",
    });
  }
  async function copy(provider: Provider, source: string, target: string) {
    events.push(`copy:${source}`);
    if (copyFailure === "throw") throw new Error("copy unavailable");
    if (copyFailure === "false" || !objects[provider].has(source))
      return err({ reason: "MEDIA_COPY_FAILED", message: "missing source" });
    if (objects[provider].has(target))
      return err({
        reason: "MEDIA_TARGET_EXISTS",
        message: "destination exists",
      });
    objects[provider].set(target, objects[provider].get(source)!);
    await afterCopy?.();
    revision += 1;
    return ok({
      success: true,
      sourceEtag: '"source-etag"',
      commitOid: revision.toString(16).padStart(40, "0"),
    });
  }
  function remove(provider: Provider, source: string) {
    events.push(`delete:${source}`);
    if (deleteFailure) return false;
    objects[provider].delete(source);
    return true;
  }
  beforeEach(async () => {
    ctx = createAdminTestContext();
    await seedUser(ctx.db, ctx.session.user);
    objects = {
      r2: new Map(),
      s3: new Map(),
      huggingface: new Map(),
      webdav: new Map(),
    };
    events = [];
    afterCopy = undefined;
    copyFailure = undefined;
    deleteFailure = false;
    revision = 0;
    vi.spyOn(ConfigService, "getSystemConfig").mockResolvedValue(config);
    vi.spyOn(Storage, "copyObjectWithVersion").mockImplementation(
      async (_env, from, to) => {
        const version = objects.r2.get(from);
        const result = await copy("r2", from, to);
        return { success: !result.error, version };
      },
    );
    vi.spyOn(ctx.env.R2, "head").mockImplementation(async (key) =>
      objects.r2.has(key)
        ? ({ version: objects.r2.get(key)! } as R2Object)
        : null,
    );
    vi.spyOn(ctx.env.R2, "delete").mockImplementation(async (keys) => {
      for (const key of typeof keys === "string" ? [keys] : keys)
        if (!remove("r2", key)) throw new Error("delete failed");
    });
    vi.spyOn(Storage, "listAllKeys").mockImplementation(
      async (_env, prefix = "") =>
        [...objects.r2.keys()].filter((key) => key.startsWith(prefix)),
    );
    vi.spyOn(S3, "copyS3Object").mockImplementation((_cfg, from, to) =>
      copy("s3", from, to),
    );
    vi.spyOn(S3, "deleteS3Object").mockImplementation(async (_cfg, key) =>
      remove("s3", key)
        ? ok({ success: true })
        : err({ reason: "S3_DELETE_FAILED", message: "failed" }),
    );
    vi.spyOn(S3, "listAllS3Keys").mockImplementation(
      async (_cfg, prefix = "") =>
        ok([...objects.s3.keys()].filter((key) => key.startsWith(prefix))),
    );
    vi.spyOn(HF, "copyHuggingFaceFile").mockImplementation((_cfg, from, to) =>
      copy("huggingface", from, to),
    );
    vi.spyOn(HF, "deleteHuggingFaceFiles").mockImplementation(
      async (_cfg, keys) => {
        if (deleteFailure)
          return err({
            reason: "HUGGINGFACE_DELETE_FAILED",
            message: "failed",
          });
        for (const key of keys) remove("huggingface", key);
        return ok({ deleted: keys.length });
      },
    );
    vi.spyOn(HF, "listAllHuggingFacePaths").mockImplementation(
      async (_cfg, prefix) =>
        ok(
          [...objects.huggingface.keys()].filter((key) =>
            key.startsWith(`${prefix}/`),
          ),
        ),
    );
    vi.spyOn(DAV, "copyWebDavObject").mockImplementation((_cfg, from, to) =>
      copy("webdav", from, to),
    );
    vi.spyOn(DAV, "deleteWebDavPaths").mockImplementation(
      async (_cfg, keys) => {
        const failed = keys.filter((key) => !remove("webdav", key));
        return ok({ deleted: keys.length - failed.length, failed });
      },
    );
    vi.spyOn(DAV, "listAllWebDavFilePaths").mockImplementation(
      async (_cfg, prefix) =>
        ok(
          [...objects.webdav.keys()].filter((key) =>
            key.startsWith(`${prefix}/`),
          ),
        ),
    );
  });

  describe.each(providers)("%s", (provider) => {
    it.each([
      "editable",
      "snapshot",
      "both",
      "relation",
    ] as const)("rejects %s references for single move, external rename, folder and batch before copying", async (mode) => {
      const source = await seed(provider);
      await reference(source, mode); // Body-only cases intentionally have NO post_media rows.
      expect((await move(provider)).error?.reason).toBe("MEDIA_IN_USE");
      if (provider !== "r2")
        expect(
          (
            await Service.updateMediaName(ctx, {
              providerId: provider,
              key: source.key,
              name: "b.png",
            })
          ).error?.reason,
        ).toBe("MEDIA_IN_USE");
      expect(
        (
          await Service.renameFolder(ctx, {
            providerId: provider,
            key: "old/",
            name: "new",
          })
        ).error?.reason,
      ).toBe("MEDIA_IN_USE");
      expect(
        await Service.moveMediaFiles(ctx, {
          providerId: provider,
          keys: [source.key],
          targetFolder: "new",
        }),
      ).toEqual({
        moved: 0,
        skipped: 0,
        movedKeys: [],
        failedKeys: [source.key],
        skippedKeys: [],
        error: "MEDIA_IN_USE",
      });
      expect(events).toEqual([]);
      expect(await Repo.getMediaByKey(ctx.db, source.key)).toEqual(source);
    });

    it("copies, commits real D1, then cleans source", async () => {
      await seed(provider);
      const original = Repo.updateMediaPathIfUnchanged;
      vi.spyOn(Repo, "updateMediaPathIfUnchanged").mockImplementation(
        async (...args) => {
          events.push("commit");
          return original(...args);
        },
      );
      expect(unwrap(await move(provider))).toEqual({ success: true });
      expect(events).toEqual(["copy:old/a.png", "commit", "delete:old/a.png"]);
      if (provider === "r2") {
        expect(ctx.env.R2.head).toHaveBeenCalledWith("old/a.png");
        expect(ctx.env.R2.delete).toHaveBeenCalledWith("old/a.png");
      }
      if (provider === "s3")
        expect(S3.deleteS3Object).toHaveBeenCalledWith(
          expect.anything(),
          "old/a.png",
          '"source-etag"',
        );
      if (provider === "webdav")
        expect(DAV.deleteWebDavPaths).toHaveBeenCalledWith(
          expect.anything(),
          ["old/a.png"],
          '"source-etag"',
        );
      expect(objects[provider].get("new/a.png")).toBe("source:old/a.png");
      expect(objects[provider].has("old/a.png")).toBe(false);
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toBeUndefined();
      expect(await Repo.getMediaByKey(ctx.db, "new/a.png")).toMatchObject({
        key: "new/a.png",
        url: url(provider, "new/a.png"),
        fileName: "a.png",
      });
    });

    it.each([
      true,
      false,
    ])("preserves a %s tracked destination and original bytes", async (tracked) => {
      await seed(provider);
      if (tracked) await seed(provider, "new/a.png");
      objects[provider].set("new/a.png", "unrelated target");
      expect((await move(provider)).error).toBeTruthy();
      expect(objects[provider].get("new/a.png")).toBe("unrelated target");
      expect(objects[provider].get("old/a.png")).toBe("source:old/a.png");
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toBeDefined();
      expect(events.some((event) => event.startsWith("delete:"))).toBe(false);
      if (tracked) expect(events).toEqual([]);
    });

    it.each([
      "false",
      "throw",
    ] as const)("retains source on copy %s", async (failure) => {
      await seed(provider);
      copyFailure = failure;
      expect((await move(provider)).error).toBeTruthy();
      expect(objects[provider].has("old/a.png")).toBe(true);
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toBeDefined();
      expect(events).toEqual(["copy:old/a.png"]);
    });

    it("retains both copies on a real target unique race and refuses to overwrite on retry", async () => {
      await seed(provider);
      afterCopy = async () => {
        await Repo.insertMedia(ctx.db, {
          provider: "discord",
          key: "new/a.png",
          url: "https://other.example/a",
          fileName: "other",
          mimeType: "image/png",
          sizeInBytes: 2,
        });
      };
      expect((await move(provider)).error?.reason).toBe("MEDIA_MOVE_FAILED");
      expect(objects[provider].get("old/a.png")).toBe("source:old/a.png");
      expect(objects[provider].get("new/a.png")).toBe("source:old/a.png");
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toBeDefined();
      afterCopy = undefined;
      expect((await move(provider)).error?.reason).toBe("MEDIA_TARGET_EXISTS");
      expect(events).toEqual(["copy:old/a.png"]);
    });

    it("rejects a same-source metadata race without deleting either byte copy", async () => {
      const source = await seed(provider);
      afterCopy = async () => {
        await ctx.db
          .update(MediaTable)
          .set({ fileName: "concurrent" })
          .where(eq(MediaTable.id, source.id));
      };
      expect((await move(provider)).error?.reason).toBe("MEDIA_CHANGED");
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toMatchObject({
        fileName: "concurrent",
      });
      expect(objects[provider].has("old/a.png")).toBe(true);
      expect(objects[provider].has("new/a.png")).toBe(true);
      expect(events).toEqual(["copy:old/a.png"]);
    });

    it("rechecks references saved while copying", async () => {
      const source = await seed(provider);
      afterCopy = async () => {
        await reference(source, "snapshot");
      };
      expect((await move(provider)).error?.reason).toBe("MEDIA_IN_USE");
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toBeDefined();
      expect(events).toEqual(["copy:old/a.png"]);
    });

    it("rejects a late raw reference after the original URL is reserved for cleanup", async () => {
      const source = await seed(provider);
      const original = Repo.updateMediaPathIfUnchanged;
      vi.spyOn(Repo, "updateMediaPathIfUnchanged").mockImplementation(
        async (...args) => {
          const committed = await original(...args);
          await expect(reference(source, "editable")).rejects.toMatchObject({
            cause: expect.objectContaining({
              message: expect.stringContaining(
                "MEDIA_REFERENCE_WRITE_REQUIRED",
              ),
            }),
          });
          return committed;
        },
      );
      expect(unwrap(await move(provider))).toEqual({ success: true });
      expect(objects[provider].has("old/a.png")).toBe(false);
      expect(await Repo.getMediaByKey(ctx.db, "new/a.png")).toBeDefined();
      expect(events).toEqual(["copy:old/a.png", "delete:old/a.png"]);
    });

    it("reports cleanup failure as committed movement (including DAV failed[])", async () => {
      await seed(provider);
      deleteFailure = true;
      expect(
        await Service.moveMediaFiles(ctx, {
          providerId: provider,
          keys: ["old/a.png"],
          targetFolder: "new",
        }),
      ).toEqual({
        moved: 1,
        skipped: 0,
        movedKeys: ["old/a.png"],
        failedKeys: [],
        skippedKeys: [],
        error: "MEDIA_REMOTE_DELETE_FAILED",
      });
      expect(objects[provider].has("old/a.png")).toBe(true);
      expect(await Repo.getMediaByKey(ctx.db, "new/a.png")).toBeDefined();
    });

    it("copies the whole folder before one metadata commit or any delete", async () => {
      await seed(provider);
      await seed(provider, "old/b.png");
      const original = Repo.updateMediaPathsIfUnchanged;
      vi.spyOn(Repo, "updateMediaPathsIfUnchanged").mockImplementation(
        async (...args) => {
          events.push("commit");
          return original(...args);
        },
      );
      expect(
        unwrap(
          await Service.renameFolder(ctx, {
            providerId: provider,
            key: "old/",
            name: "new",
          }),
        ),
      ).toMatchObject({ key: "new/" });
      expect(events.slice(0, 3)).toEqual([
        "copy:old/a.png",
        "copy:old/b.png",
        "commit",
      ]);
      expect(await Repo.getMediaByKey(ctx.db, "new/a.png")).toBeDefined();
      expect(await Repo.getMediaByKey(ctx.db, "new/b.png")).toBeDefined();
      expect(objects[provider].has("old/a.png")).toBe(false);
      if (provider === "huggingface") {
        expect(HF.copyHuggingFaceFile).toHaveBeenNthCalledWith(
          2,
          expect.anything(),
          "old/b.png",
          "new/b.png",
          "1".padStart(40, "0"),
        );
        expect(HF.deleteHuggingFaceFiles).toHaveBeenCalledWith(
          expect.anything(),
          ["old/a.png", "old/b.png"],
          "2".padStart(40, "0"),
        );
      }
    });

    it("keeps all source rows and bytes if a later folder copy conflicts", async () => {
      await seed(provider);
      await seed(provider, "old/b.png");
      objects[provider].set("new/b.png", "existing");
      expect(
        (
          await Service.renameFolder(ctx, {
            providerId: provider,
            key: "old/",
            name: "new",
          })
        ).error,
      ).toBeTruthy();
      expect(await Repo.getMediaByKey(ctx.db, "old/a.png")).toBeDefined();
      expect(await Repo.getMediaByKey(ctx.db, "old/b.png")).toBeDefined();
      expect(objects[provider].get("new/b.png")).toBe("existing");
      expect(events.some((event) => event.startsWith("delete:"))).toBe(false);
    });
  });

  it("allows R2 display-name edits even when both Post bodies reference it", async () => {
    const source = await seed("r2");
    await reference(source, "both");
    expect(
      unwrap(
        await Service.updateMediaName(ctx, {
          key: source.key,
          name: "Pretty name",
        }),
      ),
    ).toEqual({ success: true });
    expect(await Repo.getMediaByKey(ctx.db, source.key)).toMatchObject({
      key: source.key,
      url: source.url,
      fileName: "Pretty name",
    });
    expect(events).toEqual([]);
  });

  it("reports first failure, later success, skips and deduplicated original keys exactly", async () => {
    await seed("r2");
    await seed("r2", "new/same.png");
    const result = await Service.moveMediaFiles(ctx, {
      keys: [
        "missing.png",
        "old/a.png",
        "old/a.png",
        "folder/",
        "new/same.png",
        "tail.png",
      ],
      targetFolder: "new",
    });
    expect(result).toEqual({
      moved: 1,
      skipped: 2,
      movedKeys: ["old/a.png"],
      failedKeys: ["missing.png", "tail.png"],
      skippedKeys: ["folder/", "new/same.png"],
      error: "MEDIA_NOT_FOUND",
    });
    await seed("r2", "missing.png");
    await seed("r2", "tail.png");
    expect(
      await Service.moveMediaFiles(ctx, {
        keys: result.failedKeys,
        targetFolder: "new",
      }),
    ).toEqual({
      moved: 2,
      skipped: 0,
      movedKeys: ["missing.png", "tail.png"],
      failedKeys: [],
      skippedKeys: [],
    });
  });

  it("returns always-present exact arrays for an empty batch", async () => {
    expect(
      await Service.moveMediaFiles(ctx, { keys: [], targetFolder: "" }),
    ).toEqual({
      moved: 0,
      skipped: 0,
      movedKeys: [],
      failedKeys: [],
      skippedKeys: [],
    });
  });

  it("folder SQL updates multiple rows and rolls back all rows on drift or target unique failure", async () => {
    const a = await seed("r2"),
      b = await seed("r2", "old/b.png");
    const changes = [a, b].map((source) => ({
      source,
      target: {
        key: `new/${source.fileName}`,
        url: `/images/new/${source.fileName}`,
      },
    }));
    await ctx.db
      .update(MediaTable)
      .set({ fileName: "drift" })
      .where(eq(MediaTable.id, b.id));
    expect(await Repo.updateMediaPathsIfUnchanged(ctx.db, changes)).toBe(false);
    expect(await Repo.getMediaByKey(ctx.db, a.key)).toBeDefined();
    await ctx.db
      .update(MediaTable)
      .set({ fileName: b.fileName })
      .where(eq(MediaTable.id, b.id));
    await seed("r2", "new/b.png");
    await expect(
      Repo.updateMediaPathsIfUnchanged(ctx.db, changes),
    ).rejects.toThrow();
    expect(await Repo.getMediaByKey(ctx.db, a.key)).toBeDefined();
    await Repo.deleteMedia(ctx.db, "new/b.png");
    expect(await Repo.updateMediaPathsIfUnchanged(ctx.db, changes)).toBe(true);
    expect(await Repo.getMediaByKey(ctx.db, "new/a.png")).toBeDefined();
    expect(await Repo.getMediaByKey(ctx.db, "new/b.png")).toBeDefined();
  });

  it("folder SQL avoids D1 bind limits for more than 100 records", async () => {
    const changes = [];
    for (let i = 0; i < 105; i++) {
      const source = await seed("r2", `old/${i}.png`);
      changes.push({
        source,
        target: { key: `new/${i}.png`, url: `/images/new/${i}.png` },
      });
    }
    expect(await Repo.updateMediaPathsIfUnchanged(ctx.db, changes)).toBe(true);
    expect(await Repo.getMediaByKeyPrefix(ctx.db, "new/")).toHaveLength(105);
  });
});

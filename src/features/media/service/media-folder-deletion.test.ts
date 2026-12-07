import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as HuggingFace from "@/features/image-hosting/channels/huggingface";
import * as WebDav from "@/features/image-hosting/channels/webdav";
import * as S3 from "@/features/image-hosting/s3/s3-upload";
import { err, ok } from "@/lib/errors";
import { createNodeD1 } from "../../../../tests/node-d1";
import * as Media from "../data/media.data";
import * as References from "../data/media-references.data";
import * as Service from "./media.service";
import { mediaProviderIdentity } from "./media-provider.service";

vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(),
}));
vi.mock("./post-media-access.service", () => ({
  mediaOwnOrigins: () => ["https://site.test"],
  getCurrentMediaAccessPosts: vi.fn(),
  applyMediaNoStoreHeaders: vi.fn(),
  filterReadableMediaItems: vi.fn(),
  mediaViewer: vi.fn(),
}));

const config = {
  ...DEFAULT_CONFIG,
  imageHosting: {
    ...DEFAULT_CONFIG.imageHosting,
    webdav: {
      baseUrl: "https://dav.test/root",
      username: "fixture-user",
      password: "fixture-password",
      publicUrl: "https://dav.test/root",
      createDirectory: true,
    },
    huggingface: { repo: "fixture/media", token: "fixture-token" },
    s3: {
      provider: "custom" as const,
      endpoint: "https://s3.test",
      bucket: "fixture-bucket",
      region: "us-east-1",
      accessKeyId: "fixture-access",
      secretAccessKey: "fixture-secret",
      publicUrl: "https://cdn.test",
    },
  },
};
let storage: ReturnType<typeof createNodeD1>;
function page(keys: string[] = [], cursor?: string): R2Objects {
  return {
    objects: keys.map((key) => ({ key })),
    delimitedPrefixes: [],
    truncated: cursor !== undefined,
    ...(cursor === undefined ? {} : { cursor }),
  } as unknown as R2Objects;
}
function context(keys: string[] = []) {
  const objects = new Set(keys);
  const head = vi.fn(async (key: string) =>
    objects.has(key) ? { version: "fixture-v1" } : null,
  );
  const remove = vi.fn(async (key: string | string[]) => {
    for (const item of Array.isArray(key) ? key : [key]) objects.delete(item);
  });
  const list = vi.fn(async (options?: R2ListOptions) =>
    page([...objects].filter((key) => key.startsWith(options?.prefix ?? ""))),
  );
  const ctx = {
    db: storage.db,
    env: { DOMAIN: "https://site.test", R2: { head, delete: remove, list } },
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof Service.deleteFolders>[0];
  return { ctx, objects, head, remove, list };
}
async function seed(key: string, provider = "r2") {
  return Media.insertMedia(storage.db, {
    provider,
    providerIdentity: await mediaProviderIdentity(
      context().ctx.env,
      provider,
      config,
    ),
    key,
    url: provider === "r2" ? `/images/${key}` : `https://dav.test/root/${key}`,
    fileName: key,
    mimeType: "image/png",
    sizeInBytes: 1,
  });
}
function davFiles() {
  return vi.spyOn(WebDav, "listAllWebDavFilePaths");
}
function davDelete() {
  return vi
    .spyOn(WebDav, "deleteWebDavPaths")
    .mockResolvedValue(ok({ deleted: 1, failed: [] }));
}
beforeEach(() => {
  storage = createNodeD1();
  vi.mocked(ConfigService.getSystemConfig).mockResolvedValue(config);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("Unexpected network request");
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("folder completion after guarded child cleanup", () => {
  it.each([
    "returned error",
    "thrown error",
  ])("fails closed on a final WebDAV listing %s", async (failure) => {
    const { ctx } = context();
    const list = davFiles().mockResolvedValueOnce(ok([]));
    if (failure === "returned error")
      list.mockResolvedValueOnce(
        err({ reason: "WEBDAV_LIST_FAILED", message: "offline" }),
      );
    else list.mockRejectedValueOnce(new Error("offline"));
    const remove = davDelete();
    const result = await Service.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["folder/"],
      deletedFolders: 0,
      deletedFolderKeys: [],
      deletedFileKeys: [],
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0][0]).toBe(list.mock.calls[1][0]);
    expect(list.mock.calls.map((call) => call[1])).toEqual([
      "folder",
      "folder",
    ]);
    expect(remove).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves a new child found on a later final-list page", async () => {
    const { ctx, objects, list, remove } = context();
    list.mockResolvedValueOnce(page([]));
    list.mockResolvedValueOnce(page([], "next-page"));
    list.mockImplementationOnce(async () => {
      objects.add("folder/new.png");
      return page(["folder/new.png"]);
    });
    const result = await Service.deleteFolders(ctx, { keys: ["folder/"] });
    expect(result.error).toMatchObject({
      failedFolderKeys: ["folder/"],
      deletedFolderKeys: [],
      deletedFolders: 0,
    });
    expect(list.mock.calls.map(([options]) => options)).toEqual([
      { prefix: "folder/", cursor: undefined },
      { prefix: "folder/", cursor: undefined },
      { prefix: "folder/", cursor: "next-page" },
    ]);
    expect(objects.has("folder/new.png")).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    expect(
      await References.getMediaDeletion(storage.db, "r2", "folder/new.png"),
    ).toBeUndefined();
  });

  it("finishes only after all final-list pages are empty", async () => {
    const { ctx, list, remove } = context();
    list.mockResolvedValueOnce(page([]));
    list.mockResolvedValueOnce(page([], "last-page"));
    list.mockResolvedValueOnce(page([]));
    const result = await Service.deleteFolders(ctx, { keys: ["folder/"] });
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({
      deletedFolders: 1,
      deletedFolderKeys: ["folder/"],
    });
    expect(list).toHaveBeenCalledTimes(3);
    expect(remove).not.toHaveBeenCalled();
  });

  it("preserves successful child keys when the final native listing throws", async () => {
    const key = "folder/done.png";
    await seed(key);
    const { ctx, objects, list, remove } = context([key]);
    list.mockResolvedValueOnce(page([key]));
    list.mockRejectedValueOnce(new Error("final list offline"));
    const result = await Service.deleteFolders(ctx, { keys: ["folder/"] });
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["folder/"],
      deletedFolders: 0,
      deletedFolderKeys: [],
      deletedFiles: 1,
      deletedFileKeys: [key],
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith(key);
    expect(objects.has(key)).toBe(false);
    expect(await Media.getMediaByKey(storage.db, key)).toBeUndefined();
    expect(
      await References.getMediaDeletion(storage.db, "r2", key),
    ).toMatchObject({ state: "done", version: "fixture-v1" });
  });

  it("retains each actual success when another child delete fails", async () => {
    const done = "folder/done.png",
      failed = "folder/failed.png";
    await seed(done);
    await seed(failed);
    const { ctx, objects, remove } = context([done, failed]);
    remove.mockImplementation(async (key) => {
      if (key === failed) throw new Error("retained");
      for (const item of Array.isArray(key) ? key : [key]) objects.delete(item);
    });
    const result = await Service.deleteFolders(ctx, { keys: ["folder/"] });
    expect(result.error).toMatchObject({
      failedFolderKeys: ["folder/"],
      deletedFiles: 1,
      deletedFileKeys: [done],
      skippedFiles: 1,
      deletedFolders: 0,
      deletedFolderKeys: [],
    });
    expect(objects.has(done)).toBe(false);
    expect(objects.has(failed)).toBe(true);
    expect(
      await References.getMediaDeletion(storage.db, "r2", done),
    ).toMatchObject({ state: "done" });
    expect(
      await References.getMediaDeletion(storage.db, "r2", failed),
    ).toMatchObject({ state: "blocked", version: "fixture-v1" });
  });

  it("does not count a marker when the actual R2 delete rejects", async () => {
    const { ctx, objects, remove } = context(["folder/"]);
    remove.mockRejectedValueOnce(new Error("marker retained"));
    const result = await Service.deleteFolders(ctx, { keys: ["folder/"] });
    expect(result.error).toMatchObject({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: ["folder/"],
      deletedFolders: 0,
      deletedFolderKeys: [],
      deletedFileKeys: [],
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith("folder/");
    expect(objects.has("folder/")).toBe(true);
    expect(
      await References.getMediaDeletion(storage.db, "r2", "folder/"),
    ).toMatchObject({ state: "blocked", version: "fixture-v1" });
  });

  it.each([
    "s3",
    "huggingface",
  ] as const)("rechecks the complete %s prefix with the captured config and preserves new items", async (providerId) => {
    const { ctx } = context();
    const list =
      providerId === "s3"
        ? vi.spyOn(S3, "listAllS3Keys")
        : vi.spyOn(HuggingFace, "listAllHuggingFacePaths");
    list
      .mockResolvedValueOnce(ok([]))
      .mockResolvedValueOnce(ok(["folder/new.png"]));
    const removeS3 = vi.spyOn(S3, "deleteS3Object");
    const removeHF = vi.spyOn(HuggingFace, "deleteHuggingFaceFiles");
    const result = await Service.deleteFolders(ctx, {
      providerId,
      keys: ["folder/"],
    });
    expect(result.error).toMatchObject({
      failedFolderKeys: ["folder/"],
      deletedFolderKeys: [],
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0][0]).toBe(list.mock.calls[1][0]);
    expect(list.mock.calls[0][1]).toBe(list.mock.calls[1][1]);
    expect(removeS3).not.toHaveBeenCalled();
    expect(removeHF).not.toHaveBeenCalled();
  });
});

describe("WebDAV collection absence proof", () => {
  it.each([
    200, 401, 403, 405, 500,
  ])("does not claim collection deletion from empty file lists and HEAD %s", async (status) => {
    const { ctx } = context();
    davFiles().mockResolvedValue(ok([]));
    const remove = davDelete();
    const request = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", request);
    const result = await Service.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.error).toMatchObject({
      failedFolderKeys: ["folder/"],
      deletedFolders: 0,
      deletedFolderKeys: [],
    });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "https://dav.test/root/folder/",
      {
        method: "HEAD",
        redirect: "error",
        headers: {
          Authorization: `Basic ${btoa("fixture-user:fixture-password")}`,
        },
      },
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it("accepts only confirmed collection absence after both complete listings", async () => {
    const { ctx } = context();
    const list = davFiles().mockResolvedValue(ok([]));
    const remove = davDelete();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    const result = await Service.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({
      deletedFolders: 1,
      deletedFolderKeys: ["folder/"],
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(remove).not.toHaveBeenCalled();
  });

  it("preserves child deletion receipts when the collection still exists", async () => {
    const key = "folder/done.png";
    await seed(key, "webdav");
    const { ctx } = context();
    davFiles()
      .mockResolvedValueOnce(ok([key]))
      .mockResolvedValueOnce(ok([]));
    const remove = davDelete();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: string | URL | Request) =>
          new Response(null, {
            status: 200,
            headers: String(url).endsWith(".png") ? { ETag: '"dav-v1"' } : {},
          }),
      ),
    );
    const result = await Service.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.error).toMatchObject({
      failedFolderKeys: ["folder/"],
      deletedFolders: 0,
      deletedFolderKeys: [],
      deletedFiles: 1,
      deletedFileKeys: [key],
      skippedFiles: 0,
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      config.imageHosting.webdav,
      [key],
      '"dav-v1"',
    );
    expect(await Media.getMediaByKey(storage.db, key)).toBeUndefined();
    expect(
      await References.getMediaDeletion(storage.db, "webdav", key),
    ).toMatchObject({ state: "done", version: '"dav-v1"' });
  });

  it("fails closed if the collection existence request throws", async () => {
    const { ctx } = context();
    davFiles().mockResolvedValue(ok([]));
    const remove = davDelete();
    const result = await Service.deleteFolders(ctx, {
      providerId: "webdav",
      keys: ["folder/"],
    });
    expect(result.error).toMatchObject({
      failedFolderKeys: ["folder/"],
      deletedFolderKeys: [],
    });
    expect(remove).not.toHaveBeenCalled();
  });
});

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import { IMGBB_API_ENDPOINT } from "@/features/image-hosting/image-hosting.schema";
import { MediaTable } from "@/lib/db/schema";
import { ok } from "@/lib/errors";
import { createNodeD1 } from "../../../../tests/node-d1";
import * as MediaRepo from "../data/media.data";
import * as Storage from "../data/media.storage";
import * as References from "../data/media-references.data";
import * as MediaService from "./media.service";

vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(),
}));
vi.mock("@/features/image-hosting/moderation/moderation.service", () => ({
  enforceImageModeration: vi.fn(async () => ok({})),
}));
vi.mock("./post-media-access.service", () => ({
  mediaOwnOrigins: () => [],
  getCurrentPostMediaKeys: vi.fn(async () => []),
  getCurrentMediaAccessPosts: vi.fn(async () => []),
  applyMediaNoStoreHeaders: vi.fn(),
  filterReadableMediaItems: vi.fn(),
  mediaViewer: vi.fn(),
}));

const nativeDelete = vi.fn(async (_key: string | string[]) => {});
let storage: ReturnType<typeof createNodeD1>;
function context() {
  return {
    db: storage.db,
    env: {
      R2: {
        head: vi.fn(async () => ({ version: "native-v1" })),
        delete: nativeDelete,
      },
    } as unknown as Env,
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof MediaService.uploadToProvider>[0];
}
function nativeObjects(
  afterCopy: () => Promise<void> = async () => {},
  sourceVersion: string | null = "native-v1",
) {
  const sourceBytes = new Uint8Array([0, 1, 127, 128, 254, 255]);
  const objects = new Map<string, Uint8Array>([
    ["old/file.png", sourceBytes.slice()],
  ]);
  const ctx = context();
  ctx.env.R2 = {
    get: vi.fn(async (key: string) => {
      const bytes = objects.get(key);
      return bytes
        ? { body: bytes.slice(), version: sourceVersion ?? undefined }
        : null;
    }),
    put: vi.fn(async (key: string, body: Uint8Array) => {
      if (objects.has(key)) return null;
      objects.set(key, body.slice());
      await afterCopy();
      return { version: "destination-v1" };
    }),
    head: vi.fn(async (key: string) =>
      objects.has(key) ? { version: "native-v1" } : null,
    ),
    delete: nativeDelete,
  } as unknown as R2Bucket;
  nativeDelete.mockImplementation(async (key) => {
    for (const item of Array.isArray(key) ? key : [key]) objects.delete(item);
  });
  return { ctx, objects, sourceBytes };
}
function seed(provider: string, key: string) {
  return MediaRepo.insertMedia(storage.db, {
    provider,
    key,
    url: `/images/${key}`,
    fileName: key.split("/").at(-1)!,
    mimeType: "image/png",
    sizeInBytes: 1,
  });
}
beforeEach(() => {
  storage = createNodeD1();
  nativeDelete.mockReset().mockResolvedValue(undefined);
  vi.mocked(ConfigService.getSystemConfig).mockResolvedValue(DEFAULT_CONFIG);
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("native media provider compatibility with real D1 adapter", () => {
  it.each([
    "r2",
    "r2-native",
  ])("renames and moves an existing %s record through the native library", async (provider) => {
    await seed(provider, "old/file.png");
    expect(
      (
        await MediaService.updateMediaName(context(), {
          key: "old/file.png",
          name: "Display name",
          providerId: "r2-native",
        })
      ).error,
    ).toBeNull();
    vi.spyOn(Storage, "copyObjectWithVersion").mockResolvedValue({
      success: true,
      version: "native-v1",
    });
    vi.spyOn(Storage, "deleteFromR2").mockResolvedValue(undefined);
    expect(
      (
        await MediaService.moveMediaFile(context(), {
          key: "old/file.png",
          targetFolder: "new",
          providerId: "r2-native",
        })
      ).error,
    ).toBeNull();
    const row = await MediaRepo.getMediaByKey(storage.db, "new/file.png");
    expect(row).toMatchObject({
      provider,
      fileName: "Display name",
      url: "/images/new/file.png",
    });
    expect(
      await MediaRepo.getMediaByKey(storage.db, "old/file.png"),
    ).toBeUndefined();
    expect(nativeDelete).toHaveBeenCalledWith("old/file.png");
  });
  it("keeps copied bytes when a post saves a reference while the copy is in flight", async () => {
    await seed("r2", "old/file.png");
    const { ctx, objects, sourceBytes } = nativeObjects(async () => {
      await storage.binding
        .prepare(
          "INSERT INTO posts(title,slug,summary) VALUES('Post','post','/images/old/file.png')",
        )
        .run();
    });
    const result = await MediaService.moveMediaFile(ctx, {
      key: "old/file.png",
      targetFolder: "new",
    });
    expect(result.error?.reason).toBe("MEDIA_IN_USE");
    expect(
      await MediaRepo.getMediaByKey(storage.db, "old/file.png"),
    ).toBeDefined();
    expect(objects.get("old/file.png")).toEqual(sourceBytes);
    expect(objects.get("new/file.png")).toEqual(sourceBytes);
    expect(nativeDelete).not.toHaveBeenCalled();
  });
  it("keeps source and destination when the source row changes before the path CAS", async () => {
    await seed("r2", "old/file.png");
    const { ctx, objects, sourceBytes } = nativeObjects(async () => {
      await MediaRepo.updateMediaName(
        storage.db,
        "old/file.png",
        "Competing name",
      );
    });
    const result = await MediaService.moveMediaFile(ctx, {
      key: "old/file.png",
      targetFolder: "new",
    });
    expect(result.error?.reason).toBe("MEDIA_CHANGED");
    expect(
      await MediaRepo.getMediaByKey(storage.db, "old/file.png"),
    ).toMatchObject({ fileName: "Competing name" });
    expect(
      await MediaRepo.getMediaByKey(storage.db, "new/file.png"),
    ).toBeUndefined();
    expect(objects.get("old/file.png")).toEqual(sourceBytes);
    expect(objects.get("new/file.png")).toEqual(sourceBytes);
    expect(nativeDelete).not.toHaveBeenCalled();
  });
  it("commits a move with a durable blocked cleanup when the copy has no source version", async () => {
    await seed("r2", "old/file.png");
    const { ctx, objects, sourceBytes } = nativeObjects(undefined, null);
    const result = await MediaService.moveMediaFile(ctx, {
      key: "old/file.png",
      targetFolder: "new",
    });
    expect(result.data).toMatchObject({
      success: true,
      cleanupError: "MEDIA_REMOTE_VERSION_UNPROVEN",
    });
    expect(
      await MediaRepo.getMediaByKey(storage.db, "new/file.png"),
    ).toBeDefined();
    expect(
      await References.getMediaDeletion(storage.db, "r2", "old/file.png"),
    ).toMatchObject({ operation: "move", state: "blocked", version: null });
    expect(objects.get("old/file.png")).toEqual(sourceBytes);
    expect(objects.get("new/file.png")).toEqual(sourceBytes);
    expect(ctx.env.R2.head).not.toHaveBeenCalled();
    expect(nativeDelete).not.toHaveBeenCalled();
  });
  it("preserves a destination copy and its moved record when old-source cleanup fails", async () => {
    await seed("r2", "old/file.png");
    const { ctx, objects, sourceBytes } = nativeObjects();
    nativeDelete.mockRejectedValueOnce(new Error("fixture delete failure"));
    const result = await MediaService.moveMediaFile(ctx, {
      key: "old/file.png",
      targetFolder: "new",
    });
    expect(result.data).toMatchObject({
      success: true,
      cleanupError: "MEDIA_REMOTE_DELETE_FAILED",
    });
    expect(
      await MediaRepo.getMediaByKey(storage.db, "new/file.png"),
    ).toBeDefined();
    expect(
      await References.getMediaDeletion(storage.db, "r2", "old/file.png"),
    ).toMatchObject({
      state: "blocked",
      version: "native-v1",
      targetKey: "new/file.png",
    });
    expect(objects.get("old/file.png")).toEqual(sourceBytes);
    expect(objects.get("new/file.png")).toEqual(sourceBytes);
    expect(nativeDelete).toHaveBeenCalledExactlyOnceWith("old/file.png");
  });
  it("rejects scope changes during a copy before metadata is moved", async () => {
    await seed("r2", "old/file.png");
    const { ctx, objects, sourceBytes } = nativeObjects(async () => {
      ctx.env.DOMAIN = "https://replacement.test";
    });
    const result = await MediaService.moveMediaFile(ctx, {
      key: "old/file.png",
      targetFolder: "new",
    });
    expect(result.error?.reason).toBe("MEDIA_PROVIDER_CHANGED");
    expect(
      await MediaRepo.getMediaByKey(storage.db, "old/file.png"),
    ).toBeDefined();
    expect(objects.get("old/file.png")).toEqual(sourceBytes);
    expect(objects.get("new/file.png")).toEqual(sourceBytes);
    expect(nativeDelete).not.toHaveBeenCalled();
  });
  it("lists, prefixes and deletes both native spellings without including other providers", async () => {
    await seed("r2", "same/old.png");
    await seed("r2-native", "same/native.png");
    await seed("s3", "same/remote.png");
    for (const alias of ["r2", "r2-native"]) {
      expect(
        (await MediaRepo.getMediaByProvider(storage.db, alias)).items,
      ).toHaveLength(2);
      expect(
        await MediaRepo.getMediaByKeyPrefix(storage.db, "same/", alias),
      ).toHaveLength(2);
    }
    await MediaRepo.updateMediaKeyPrefix(
      storage.db,
      "same/",
      "renamed/",
      "r2-native",
    );
    expect(
      await MediaRepo.getMediaByKeyPrefix(storage.db, "renamed/", "r2"),
    ).toHaveLength(2);
    await MediaRepo.deleteMediaByKeys(
      storage.db,
      ["renamed/old.png", "renamed/native.png", "same/remote.png"],
      "r2-native",
    );
    expect(await storage.db.select().from(MediaTable)).toHaveLength(1);
    expect(
      await MediaRepo.getMediaByKey(storage.db, "same/remote.png"),
    ).toMatchObject({ provider: "s3" });
  });
  it("keeps exact provider compare-and-swap even when the two aliases are readable together", async () => {
    const original = await seed("r2-native", "old/file.png");
    await storage.db
      .update(MediaTable)
      .set({ provider: "r2" })
      .where(eq(MediaTable.id, original.id));
    expect(
      await MediaRepo.updateMediaPathIfUnchanged(storage.db, original, {
        key: "new/file.png",
        fileName: "file.png",
        url: "/images/new/file.png",
      }),
    ).toBe(false);
    expect(
      await MediaRepo.getMediaByKey(storage.db, original.key),
    ).toMatchObject({ provider: "r2" });
  });
});

describe("explicit API-key media provider transport", () => {
  const providers = [
    {
      id: "first",
      name: "Unselected",
      type: "imgbb" as const,
      apiKey: "first-test-key",
      articleEnabled: true,
    },
    {
      id: "selected",
      name: "Selected",
      type: "ffsky" as const,
      apiKey: "selected-test-key",
      apiEndpoint: "https://selected.example/upload",
      articleEnabled: false,
    },
  ];
  function configure() {
    vi.mocked(ConfigService.getSystemConfig).mockResolvedValue({
      ...DEFAULT_CONFIG,
      imageHosting: { ...DEFAULT_CONFIG.imageHosting, apiProviders: providers },
    });
  }
  it("uses the selected instance endpoint, credentials, field and durable provider row", async () => {
    configure();
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json({ image: { url: "https://selected.example/image.png" } }),
      );
    vi.stubGlobal("fetch", request);
    const file = new File(["png"], "sample.png", { type: "image/png" });
    const result = await MediaService.uploadToProvider(
      context(),
      { providerId: "selected", folder: "" },
      file,
    );
    expect(result.error).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    const [endpoint, init] = request.mock.calls[0];
    expect(endpoint).toBe(providers[1].apiEndpoint);
    expect(endpoint).not.toBe(IMGBB_API_ENDPOINT);
    expect(init.body.get("key")).toBe("selected-test-key");
    expect(init.body.get("source")).toBe("cG5n");
    expect(init.body.has("image")).toBe(false);
    expect(await storage.db.select().from(MediaTable)).toMatchObject([
      { provider: "selected", url: "https://selected.example/image.png" },
    ]);
  });
  it("does not fall through to another configured instance on request failure", async () => {
    configure();
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { message: "selected rejected" } },
          { status: 403 },
        ),
      );
    vi.stubGlobal("fetch", request);
    const result = await MediaService.uploadToProvider(
      context(),
      { providerId: "selected", folder: "" },
      new File(["x"], "x.png", { type: "image/png" }),
    );
    expect(result.error?.reason).toBe("PROVIDER_REQUEST_FAILED");
    expect(request).toHaveBeenCalledTimes(1);
    expect(await storage.db.select().from(MediaTable)).toEqual([]);
  });
  it("rejects a missing selected provider before any external call", async () => {
    configure();
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const result = await MediaService.uploadToProvider(
      context(),
      { providerId: "missing", folder: "" },
      new File(["x"], "x.png", { type: "image/png" }),
    );
    expect(result.error?.reason).toBe("PROVIDER_NOT_CONFIGURED");
    expect(request).not.toHaveBeenCalled();
  });
});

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
import * as MediaService from "./media.service";

vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(),
}));
vi.mock("@/features/image-hosting/moderation/moderation.service", () => ({
  enforceImageModeration: vi.fn(async () => ok({})),
}));
vi.mock("./post-media-access.service", () => ({
  getCurrentPostMediaKeys: vi.fn(async () => []),
  getCurrentMediaAccessPosts: vi.fn(async () => []),
  applyMediaNoStoreHeaders: vi.fn(),
  filterReadableMediaItems: vi.fn(),
  mediaViewer: vi.fn(),
}));

let storage: ReturnType<typeof createNodeD1>;
function context() {
  return {
    db: storage.db,
    env: {} as Env,
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof MediaService.uploadToProvider>[0];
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
    vi.spyOn(Storage, "copyObject").mockResolvedValue(true);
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
    expect(Storage.deleteFromR2).toHaveBeenCalledWith(
      expect.anything(),
      "old/file.png",
    );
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

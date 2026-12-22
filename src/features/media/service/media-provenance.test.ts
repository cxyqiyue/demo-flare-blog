import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONFIG,
  type SystemConfig,
} from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as Telegram from "@/features/image-hosting/channels/telegram";
import * as WebDav from "@/features/image-hosting/channels/webdav";
import * as ImageHosting from "@/features/image-hosting/image-hosting.service";
import { enforceImageModeration } from "@/features/image-hosting/moderation/moderation.service";
import { MediaTable } from "@/lib/db/schema/media.table";
import { MediaDeletionLedgerTable } from "@/lib/db/schema/media-references.table";
import { ok } from "@/lib/errors";
import { createNodeD1 } from "../../../../tests/node-d1";
import * as MediaRepo from "../data/media.data";
import { resolveProxiedMedia } from "./link-access.service";
import * as MediaService from "./media.service";
import * as Cleanup from "./media-cleanup.service";
import {
  captureMediaUploadProvenance,
  mediaProviderIdentity,
} from "./media-provider.service";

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

let storage: ReturnType<typeof createNodeD1>;
type FixtureConfig = SystemConfig & {
  imageHosting: NonNullable<SystemConfig["imageHosting"]>;
};
let current: FixtureConfig;
function context() {
  return {
    db: storage.db,
    env: {
      DB: storage.binding,
      DOMAIN: "https://site.test",
      ADMIN_EMAIL: "admin@site.test",
      R2: {
        head: vi.fn(async () => ({ version: "replacement-v2" })),
        delete: vi.fn(async () => {}),
      },
    },
    session: { user: { email: "admin@site.test" } },
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof ImageHosting.uploadForArticle>[0];
}
function config(chatId = "chat-A"): FixtureConfig {
  const value: FixtureConfig = {
    ...structuredClone(DEFAULT_CONFIG),
    imageHosting: { ...DEFAULT_CONFIG.imageHosting },
  };
  value.imageHosting.activeProvider = "telegram";
  value.imageHosting.telegram = {
    botToken: "fixture-token",
    chatId,
    proxyUrl: "",
  };
  value.imageHosting.webdav = {
    baseUrl: "https://dav.test/private/root",
    publicUrl: "https://cdn.test/images",
    username: "fixture-user",
    password: "fixture-password",
  };
  value.imageHosting.moderation = { channel: "off" };
  return value;
}
function file() {
  return new File(["fixture bytes"], "photo.png", { type: "image/png" });
}
function form() {
  const body = new FormData();
  body.append("image", file());
  return body;
}
async function registered(
  provider: string,
  key: string,
  identity: string | null,
) {
  return MediaRepo.insertMedia(storage.db, {
    provider,
    key,
    providerIdentity: identity,
    url: `/media/file/${provider}/${encodeURIComponent(key)}`,
    fileName: "photo.png",
    mimeType: "image/png",
    sizeInBytes: 13,
  });
}
beforeEach(() => {
  storage = createNodeD1();
  current = config();
  vi.mocked(ConfigService.getSystemConfig).mockImplementation(
    async () => current,
  );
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

/** Real local D1 and actual entrypoints; every provider request remains a stub. */
describe("media upload connection provenance", () => {
  it.each([
    "article",
    "comment",
    "library",
  ] as const)("keeps the original %s upload identity after settings change during I/O", async (pathway) => {
    const ctx = context();
    const identityA = await mediaProviderIdentity(ctx.env, "telegram", current);
    vi.spyOn(Telegram, "uploadToTelegramChannel").mockImplementation(
      async (connection) => {
        expect(connection.chatId).toBe("chat-A");
        current = config("chat-B");
        return ok({
          url: "https://telegram.test/photo.png",
          messageId: "42",
          fileId: "file_A",
          fileName: "photo.png",
          mimeType: "image/png",
          sizeInBytes: 13,
        });
      },
    );
    const result =
      pathway === "library"
        ? await MediaService.uploadToProvider(
            ctx,
            { providerId: "telegram", folder: "" },
            file(),
          )
        : pathway === "article"
          ? await ImageHosting.uploadForArticle(ctx, form())
          : await ImageHosting.uploadCommentImage(ctx, form());
    expect(result.error).toBeNull();
    const rows = await storage.db.select().from(MediaTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider: "telegram",
      providerIdentity: identityA,
      key: "telegram/42:file_A",
    });
    expect(rows[0].providerIdentity).not.toBe(
      await mediaProviderIdentity(ctx.env, "telegram", current),
    );
    const remove = vi.spyOn(Telegram, "deleteTelegramMessage");
    expect(
      (
        await Cleanup.reserveMediaCleanup(ctx, {
          provider: "telegram",
          key: rows[0].key,
          url: rows[0].url,
          media: rows[0],
        })
      ).error?.reason,
    ).toBe("MEDIA_PROVIDER_CHANGED");
    const upstream = vi.spyOn(Telegram, "getTelegramFileUrl");
    expect(
      (await resolveProxiedMedia(ctx, "telegram", "00042:file_A")).error
        ?.reason,
    ).toBe("MEDIA_PROVIDER_CHANGED");
    expect(remove).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    "article",
    "comment",
  ] as const)("registers the exact API instance for %s without exposing its digest in the response", async (pathway) => {
    const ctx = context();
    current.imageHosting.activeProvider = "api-key";
    current.imageHosting.apiProviders = [
      {
        id: "ffsky-first",
        name: "first",
        type: "ffsky",
        apiKey: "fixture-A",
        apiEndpoint: "https://first.test/upload",
      },
      {
        id: "ffsky-second",
        name: "second",
        type: "ffsky",
        apiKey: "fixture-B",
        apiEndpoint: "https://second.test/upload",
      },
    ];
    const expected = await mediaProviderIdentity(
      ctx.env,
      "ffsky-first",
      current,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          status_code: 200,
          image: { url: "https://cdn.test/photo.png" },
        }),
      ),
    );
    const result =
      pathway === "article"
        ? await ImageHosting.uploadForArticle(ctx, form())
        : await ImageHosting.uploadCommentImage(ctx, form());
    expect(result.error).toBeNull();
    const rows = await storage.db.select().from(MediaTable);
    expect(rows[0]).toMatchObject({
      provider: "ffsky-first",
      providerIdentity: expected,
    });
    expect(result.data).not.toHaveProperty("providerIdentity");
  });

  it("keeps legacy reads compatible when provider is configured, but still fences destructive cleanup before remote I/O", async () => {
    const ctx = context();
    const row = await registered("telegram", "telegram/42:file_A", null);
    const upstream = vi.spyOn(Telegram, "getTelegramFileUrl");
    upstream.mockResolvedValue(
      ok({ url: "https://api.telegram.org/file/botfixture-token/photo.jpg" }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("ok")),
    );
    const remove = vi.spyOn(Telegram, "deleteTelegramMessage");
    // Legacy row has no stored provider_identity; reads stay compatible when the
    // current provider connection is configured.
    const read = await resolveProxiedMedia(ctx, "telegram", "00042:file_A");
    expect(read.error).toBeNull();
    expect(upstream).toHaveBeenCalled();
    // Destructive cleanup still requires proven identity.
    expect(
      (
        await Cleanup.reserveMediaCleanup(ctx, {
          provider: "telegram",
          key: row.key,
          url: row.url,
          media: row,
        })
      ).error?.reason,
    ).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
    expect(remove).not.toHaveBeenCalled();
  });

  it("does not adopt a replacement connection after the export DTO has captured the original identity", async () => {
    const ctx = context();
    const original = await mediaProviderIdentity(ctx.env, "webdav", current);
    const row = await registered("webdav", "photo.png", original);
    current.imageHosting.webdav!.baseUrl = "https://replacement.test/root";
    const replacement = await mediaProviderIdentity(ctx.env, "webdav", current);
    await storage.db
      .update(MediaTable)
      .set({ providerIdentity: replacement })
      .where(eq(MediaTable.id, row.id));
    const fetch = vi.fn(async () => new Response("replacement"));
    vi.stubGlobal("fetch", fetch);
    expect(
      (await resolveProxiedMedia(ctx, "webdav", row.key, original)).error
        ?.reason,
    ).toBe("MEDIA_PROVIDER_CHANGED");
    expect(
      (await resolveProxiedMedia(ctx, "webdav", row.key, null)).error?.reason,
    ).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a copy before contacting the current connection for a legacy external row", async () => {
    const ctx = context();
    await registered("webdav", "photo.png", null);
    const copy = vi.spyOn(WebDav, "copyWebDavObject");
    expect(
      (
        await MediaService.moveMediaFile(ctx, {
          providerId: "webdav",
          key: "photo.png",
          targetFolder: "target",
        })
      ).error?.reason,
    ).toBe("MEDIA_REMOTE_IDENTITY_UNPROVEN");
    expect(copy).not.toHaveBeenCalled();
  });

  it("keeps rejected bytes pending without probing a new version or bypassing the original connection", async () => {
    const ctx = context();
    current.imageHosting.moderation = {
      channel: "moderatecontent",
      moderateContentApiKey: "fixture",
    };
    const provenance = await captureMediaUploadProvenance(
      ctx.env,
      "webdav",
      current,
    );
    const remove = vi.spyOn(WebDav, "deleteWebDavPaths");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ rating_label: "adult" })),
    );
    const result = await enforceImageModeration(ctx, {
      url: "https://cdn.test/images/photo.png",
      key: "photo.png",
      file: file(),
      providerLabel: "webdav",
      provenance,
    });
    expect(result.error?.reason).toBe("CONTENT_MODERATION_BLOCKED");
    const [receipt] = await storage.db.select().from(MediaDeletionLedgerTable);
    expect(receipt).toMatchObject({
      state: "blocked",
      remoteIdentity: provenance.providerIdentity,
      version: null,
      lastError: "MEDIA_REMOTE_VERSION_UNPROVEN",
    });
    expect(
      (await Cleanup.executeMediaCleanup(ctx, receipt)).error?.reason,
    ).toBe("MEDIA_REMOTE_VERSION_UNPROVEN");
    expect(remove).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses the original response version for rejected bytes and leaves replacements intact", async () => {
    const ctx = context();
    const provenance = await captureMediaUploadProvenance(
      ctx.env,
      "r2",
      current,
    );
    await Cleanup.cleanupRejectedUpload(ctx, {
      provenance,
      key: "photo.png",
      url: "/images/photo.png",
      remoteVersion: "original-v1",
    });
    const [receipt] = await storage.db.select().from(MediaDeletionLedgerTable);
    expect(receipt).toMatchObject({
      state: "blocked",
      version: "original-v1",
      lastError: "MEDIA_REMOTE_CHANGED",
    });
    expect(ctx.env.R2.delete).not.toHaveBeenCalled();
  });

  it("keeps failed registration unsuccessful even when its cleanup receipt cannot be saved", async () => {
    const ctx = context();
    vi.spyOn(Telegram, "uploadToTelegramChannel").mockResolvedValue(
      ok({
        url: "https://telegram.test/photo.png",
        messageId: "42",
        fileId: "file_A",
        fileName: "photo.png",
        mimeType: "image/png",
        sizeInBytes: 13,
      }),
    );
    vi.spyOn(MediaRepo, "insertMedia").mockRejectedValue(
      new Error("D1 unavailable"),
    );
    vi.spyOn(Cleanup, "cleanupRejectedUpload").mockRejectedValue(
      new Error("D1 unavailable"),
    );
    expect(
      (await ImageHosting.uploadForArticle(ctx, form())).error?.reason,
    ).toBe("IMAGE_HOSTING_UPLOAD_FAILED");
  });
});

describe("WebDAV authenticated proxy origin", () => {
  it.each([
    undefined,
    "https://cdn.test/images",
  ])("reads the configured DAV origin and forbids redirect following (publicUrl=%s)", async (publicUrl) => {
    const ctx = context();
    current.imageHosting.webdav!.publicUrl = publicUrl;
    await registered(
      "webdav",
      "folder/a b.png",
      await mediaProviderIdentity(ctx.env, "webdav", current),
    );
    const fetch = vi.fn(async () => new Response("original"));
    vi.stubGlobal("fetch", fetch);
    const result = await resolveProxiedMedia(ctx, "webdav", "folder/a b.png");
    expect(result.error).toBeNull();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://dav.test/private/root/folder/a%20b.png",
      {
        method: "GET",
        headers: new Headers({
          Authorization: `Basic ${btoa("fixture-user:fixture-password")}`,
        }),
        credentials: "omit",
        redirect: "error",
      },
    );
  });

  it("returns a controlled failure on an origin redirect without forwarding credentials", async () => {
    const ctx = context();
    await registered(
      "webdav",
      "photo.png",
      await mediaProviderIdentity(ctx.env, "webdav", current),
    );
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return new Response(null, {
        status: 302,
        headers: { Location: "https://other.test/photo.png" },
      });
    });
    vi.stubGlobal("fetch", fetch);
    expect(
      (await resolveProxiedMedia(ctx, "webdav", "photo.png")).error?.reason,
    ).toBe("UPSTREAM_FETCH_FAILED");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

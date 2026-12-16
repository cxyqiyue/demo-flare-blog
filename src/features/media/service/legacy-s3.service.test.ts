import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import { upsertSystemConfig } from "@/features/config/data/config.data";
import * as S3 from "@/features/image-hosting/s3/s3-upload";
import { MediaTable } from "@/lib/db/schema/media.table";
import { ok } from "@/lib/errors";
import { createNodeD1 } from "../../../../tests/node-d1";
import { reconcileLegacyS3 } from "./legacy-s3.service";
import { mediaProviderIdentity } from "./media-provider.service";

const config = {
  ...DEFAULT_CONFIG,
  imageHosting: {
    ...DEFAULT_CONFIG.imageHosting,
    s3: {
      provider: "custom" as const,
      endpoint: "https://s3.example.com",
      bucket: "archive",
      region: "auto",
      accessKeyId: "fixture-id",
      secretAccessKey: "fixture-secret",
      pathPrefix: "images",
      publicUrl: "",
      articleEnabled: false,
      commentEnabled: false,
    },
  },
};

function head(size = 12, type = "image/png", etag = '"version-one"') {
  return ok(
    new Response(null, {
      headers: {
        "content-length": String(size),
        "content-type": type,
        etag,
      },
    }),
  );
}

function image(key: string) {
  return {
    provider: "s3",
    key,
    url: `https://cdn.example.com/${key}`,
    fileName: "photo.png",
    sizeInBytes: 12,
    mimeType: "image/png",
  };
}

describe("legacy S3 owner reconciliation", () => {
  let fixture: ReturnType<typeof createNodeD1>;
  let context: DbContext;
  beforeEach(async () => {
    fixture = createNodeD1();
    context = {
      db: fixture.db,
      env: { DOMAIN: "site.test" } as Env,
    };
    await upsertSystemConfig(context.db, config);
    vi.spyOn(S3, "fetchS3ImageStream").mockImplementation(async () => head());
  });
  afterEach(() => {
    fixture.close();
    vi.restoreAllMocks();
  });

  it("previews only legacy images and rechecks before updating identity once", async () => {
    await context.db
      .insert(MediaTable)
      .values([
        image("images/旧 照片.png"),
        { ...image("other.png"), providerIdentity: "previous" },
        { ...image("native.png"), provider: "r2" },
        { ...image("video.mp4"), mimeType: "video/mp4" },
      ]);
    const preview = await reconcileLegacyS3(context, { after: 0 });
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0]).toEqual({
      id: expect.any(Number),
      fileName: "photo.png",
      status: "ready",
    });
    expect(preview.confirmation).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(preview)).not.toMatch(/fixture|example.com|照片/);
    expect(S3.fetchS3ImageStream).toHaveBeenCalledWith(
      expect.anything(),
      "images/旧 照片.png",
      { method: "HEAD" },
    );
    const all = () =>
      context.db.select().from(MediaTable).orderBy(MediaTable.id);
    expect((await all())[0].providerIdentity).toBeNull();
    const input = { after: 0, confirm: preview.confirmation ?? "" };
    expect(await reconcileLegacyS3(context, input)).toMatchObject({
      stale: false,
      updated: 1,
      confirmation: null,
    });
    expect(S3.fetchS3ImageStream).toHaveBeenCalledTimes(2);
    expect((await all()).map((row) => row.providerIdentity)).toEqual([
      await mediaProviderIdentity(context.env, "s3", config),
      "previous",
      null,
      null,
    ]);
    expect(await reconcileLegacyS3(context, input)).toMatchObject({
      stale: true,
      updated: 0,
    });
  });

  it("excludes ambiguous keys, unknown sizes, reservations and invalid responses", async () => {
    await context.db
      .insert(MediaTable)
      .values([
        image("bad//photo.png"),
        image("bad/../photo.png"),
        image("bad%2Fphoto.png"),
        { ...image("empty.png"), sizeInBytes: 0 },
        image("reserved.png"),
        image("size.png"),
        image("type.png"),
        image("absent.png"),
      ]);
    await context.db.run(sql`INSERT INTO media_deletion_ledger(provider,key,object_key,url)
      VALUES ('s3','reserved.png','reserved.png','https://cdn.example.com/reserved.png')`);
    vi.mocked(S3.fetchS3ImageStream)
      .mockResolvedValueOnce(head(2))
      .mockResolvedValueOnce(head(12, "image/jpeg"))
      .mockRejectedValueOnce(new Error("private details"));
    const preview = await reconcileLegacyS3(context, { after: 0 });
    expect(preview.rows.map((item) => item.status)).toEqual([
      "blocked",
      "blocked",
      "blocked",
      "blocked",
      "blocked",
      "mismatch",
      "mismatch",
      "unavailable",
    ]);
    expect(preview.confirmation).toBeNull();
    expect(S3.fetchS3ImageStream).toHaveBeenCalledTimes(3);
  });

  it.each([
    "media",
    "reservation",
  ])("rejects concurrent %s changes during HEAD", async (change) => {
    await context.db
      .insert(MediaTable)
      .values([image("a.png"), image("b.png")]);
    const preview = await reconcileLegacyS3(context, { after: 0 });
    expect(preview.confirmation).toBeTruthy();
    vi.mocked(S3.fetchS3ImageStream).mockImplementationOnce(async () => {
      await context.db.run(
        change === "media"
          ? sql`UPDATE media SET file_name='new.png' WHERE key='b.png'`
          : sql`INSERT INTO media_deletion_ledger(provider,key,object_key,url) VALUES ('s3','b.png','b.png','https://cdn.example.com/b.png')`,
      );
      return head();
    });
    expect(
      await reconcileLegacyS3(context, {
        after: 0,
        confirm: preview.confirmation ?? "",
      }),
    ).toMatchObject({ stale: true, updated: 0 });
    expect(
      (await context.db.select().from(MediaTable)).map(
        (r) => r.providerIdentity,
      ),
    ).toEqual([null, null]);
  });
  it("requires a strong tag or valid Last-Modified", async () => {
    await context.db
      .insert(MediaTable)
      .values([image("a.png"), image("b.png"), image("c.png")]);
    for (const headers of [
      {},
      { etag: 'W/"weak"', "last-modified": "invalid" },
      { "last-modified": "Mon, 14 Dec 2020 12:00:00 GMT" },
    ] as HeadersInit[]) {
      const h = new Headers(headers);
      h.set("content-length", "12");
      h.set("content-type", "image/png");
      vi.mocked(S3.fetchS3ImageStream).mockResolvedValueOnce(
        ok(new Response(null, { headers: h })),
      );
    }
    expect(
      (await reconcileLegacyS3(context, { after: 0 })).rows.map(
        (r) => r.status,
      ),
    ).toEqual(["blocked", "blocked", "ready"]);
  });
  it("paginates by id with at most ten checks", async () => {
    await context.db
      .insert(MediaTable)
      .values(Array.from({ length: 11 }, (_, i) => image(`${i}.png`)));
    const first = await reconcileLegacyS3(context, { after: 0 });
    expect(first.next).toBe(first.rows[9].id);
    expect(S3.fetchS3ImageStream).toHaveBeenCalledTimes(10);
    const second = await reconcileLegacyS3(context, { after: first.next ?? 0 });
    expect(second.rows).toHaveLength(1);
    expect(second.next).toBeNull();
  });

  it("rejects a changed remote version and a concurrent config update without partial writes", async () => {
    await context.db
      .insert(MediaTable)
      .values([image("a.png"), image("b.png")]);
    const preview = await reconcileLegacyS3(context, { after: 0 });
    const input = { after: 0, confirm: preview.confirmation ?? "" };
    vi.mocked(S3.fetchS3ImageStream).mockResolvedValueOnce(
      head(12, "image/png", '"version-two"'),
    );
    expect((await reconcileLegacyS3(context, input)).stale).toBe(true);
    vi.mocked(S3.fetchS3ImageStream).mockImplementationOnce(async () => {
      await context.db.run(sql`UPDATE system_config SET version = version + 1`);
      return head();
    });
    expect(await reconcileLegacyS3(context, input)).toMatchObject({
      stale: true,
      updated: 0,
    });
    const rows = await context.db.select().from(MediaTable);
    expect(rows.every((row) => row.providerIdentity === null)).toBe(true);
  });
});

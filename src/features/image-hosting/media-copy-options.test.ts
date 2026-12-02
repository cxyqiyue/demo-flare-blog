import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  copyHuggingFaceFile,
  deleteHuggingFaceFiles,
} from "./channels/huggingface";
import { copyWebDavObject, deleteWebDavPaths } from "./channels/webdav";
import { copyS3Object, deleteS3Object, type S3Config } from "./s3/s3-upload";

const sha = "a".repeat(40),
  copiedSha = "b".repeat(40);
const hf = { token: "test-token", repo: "test/media" };
const dav = {
  baseUrl: "https://dav.example.com/base",
  username: "test",
  password: "test",
  createDirectory: false,
};
const s3: S3Config = {
  endpoint: "https://s3.example.com",
  bucket: "media",
  region: "us-east-1",
  accessKeyId: "test",
  secretAccessKey: "test",
  pathPrefix: "",
  publicUrl: "https://cdn.example.com",
};
const absent = () =>
  new Response(null, {
    status: 404,
    headers: { "X-Error-Code": "EntryNotFound" },
  });
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });

/** Request contracts only: no network requests and no real-provider acceptance claim. */
describe("conditional provider copy requests", () => {
  const fetcher = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetcher.mockReset();
    fetcher.mockRejectedValue(new Error("unexpected network request"));
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("HuggingFace", () => {
    function prefix() {
      fetcher
        .mockResolvedValueOnce(json({ sha }))
        .mockResolvedValueOnce(absent())
        .mockResolvedValueOnce(
          new Response("abc", { headers: { "content-length": "3" } }),
        );
    }
    it("pins source/destination and sends parentCommit, reads commitOid, never deletes during copy", async () => {
      prefix();
      fetcher.mockResolvedValueOnce(json({ commitOid: copiedSha }));
      expect(
        (await copyHuggingFaceFile(hf, "old/a b.png", "new/a b.png")).data,
      ).toEqual({ success: true, commitOid: copiedSha });
      expect(fetcher).toHaveBeenNthCalledWith(
        1,
        "https://huggingface.co/api/datasets/test/media/revision/main",
        expect.anything(),
      );
      expect(fetcher).toHaveBeenNthCalledWith(
        2,
        `https://huggingface.co/datasets/test/media/resolve/${sha}/new/a%20b.png`,
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({
            Range: "bytes=0-0",
            Accept: "application/vnd.xet-fileinfo+json, */*",
          }),
        }),
      );
      expect(fetcher).toHaveBeenNthCalledWith(
        3,
        `https://huggingface.co/datasets/test/media/resolve/${sha}/old/a%20b.png`,
        expect.anything(),
      );
      const [endpoint, options] = fetcher.mock.calls[3];
      expect(endpoint).toBe(
        "https://huggingface.co/api/datasets/test/media/commit/main",
      );
      expect(options).toMatchObject({
        method: "POST",
        headers: {
          "Content-Type": "application/x-ndjson",
          Authorization: "Bearer test-token",
        },
      });
      const lines = String(options?.body)
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(lines[0]).toMatchObject({
        key: "header",
        value: { parentCommit: sha },
      });
      expect(lines[1]).toEqual({
        key: "file",
        value: { path: "new/a b.png", content: "YWJj", encoding: "base64" },
      });
      expect(lines.some((line) => line.key === "deletedFile")).toBe(false);
    });
    it("chains a folder copy from the supplied receipt rather than silently reading main", async () => {
      prefix();
      fetcher.mockResolvedValueOnce(json({ commitOid: copiedSha }));
      expect((await copyHuggingFaceFile(hf, "a", "b", sha)).error).toBeNull();
      expect(
        String(fetcher.mock.calls[0][0]).endsWith("/revision/" + sha),
      ).toBe(true);
    });
    it.each([
      200, 403, 404, 500,
    ])("fails closed on a destination %s without an EntryNotFound receipt", async (status) => {
      fetcher
        .mockResolvedValueOnce(json({ sha }))
        .mockResolvedValueOnce(new Response(null, { status }));
      expect((await copyHuggingFaceFile(hf, "a", "b")).error).toBeTruthy();
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    it("does not accept a missing repository/revision as an absent destination", async () => {
      fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
      expect((await copyHuggingFaceFile(hf, "a", "b")).error).toBeTruthy();
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it("does not retry a parent-commit conflict or delete the source", async () => {
      prefix();
      fetcher.mockResolvedValueOnce(new Response("conflict", { status: 409 }));
      expect((await copyHuggingFaceFile(hf, "a", "b")).error?.reason).toBe(
        "HUGGINGFACE_COMMIT_FAILED",
      );
      expect(fetcher).toHaveBeenCalledTimes(4);
    });
    it.each([
      {},
      { commitOid: 123 },
      { commitOid: "not-a-sha" },
    ])("rejects malformed commit receipts %j", async (receipt) => {
      prefix();
      fetcher.mockResolvedValueOnce(json(receipt));
      expect((await copyHuggingFaceFile(hf, "a", "b")).error?.reason).toBe(
        "HUGGINGFACE_COMMIT_FAILED",
      );
      expect(fetcher).toHaveBeenCalledTimes(4);
    });
    it.each([
      null,
      "-1",
      "10485761",
      "not-a-size",
    ])("does not buffer an unsupported source size %s", async (length) => {
      fetcher
        .mockResolvedValueOnce(json({ sha }))
        .mockResolvedValueOnce(absent())
        .mockResolvedValueOnce(
          new Response("abc", {
            headers: length === null ? {} : { "content-length": length },
          }),
        );
      expect((await copyHuggingFaceFile(hf, "a", "b")).error?.reason).toBe(
        "HUGGINGFACE_COPY_FAILED",
      );
      expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it("rejects a body whose length disagrees with the header", async () => {
      fetcher
        .mockResolvedValueOnce(json({ sha }))
        .mockResolvedValueOnce(absent())
        .mockResolvedValueOnce(
          new Response("too long", { headers: { "content-length": "1" } }),
        );
      expect((await copyHuggingFaceFile(hf, "a", "b")).error).toBeTruthy();
      expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it("uses the committed revision for conditional cleanup", async () => {
      fetcher.mockResolvedValueOnce(json({ commitOid: "c".repeat(40) }));
      expect(
        (await deleteHuggingFaceFiles(hf, ["old/a"], copiedSha)).data,
      ).toEqual({ deleted: 1 });
      const lines = String(fetcher.mock.calls[0][1]?.body)
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(lines[0].value.parentCommit).toBe(copiedSha);
      expect(lines[1]).toEqual({
        key: "deletedFile",
        value: { path: "old/a" },
      });
    });
    it("refuses oversized conditional cleanup without partially deleting or retrying", async () => {
      expect(
        (
          await deleteHuggingFaceFiles(
            hf,
            Array.from({ length: 51 }, (_, i) => `old/${i}`),
            sha,
          )
        ).error,
      ).toBeTruthy();
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe("WebDAV", () => {
    it("COPYs without overwrite and deletes only with the source ETag", async () => {
      fetcher
        .mockResolvedValueOnce(
          new Response(null, { headers: { etag: '"v1"' } }),
        )
        .mockResolvedValueOnce(new Response(null, { status: 201 }));
      expect(
        (await copyWebDavObject(dav, "old/a.png", "new/a.png")).data,
      ).toEqual({ success: true, sourceEtag: '"v1"' });
      expect(fetcher.mock.calls[1]).toEqual([
        "https://dav.example.com/base/old/a.png",
        expect.objectContaining({
          method: "COPY",
          headers: expect.objectContaining({
            Destination: "https://dav.example.com/base/new/a.png",
            Overwrite: "F",
            "If-Match": '"v1"',
          }),
        }),
      ]);
      expect(fetcher).toHaveBeenCalledTimes(2);
      fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
      expect(
        (await deleteWebDavPaths(dav, ["old/a.png"], '"v1"')).data,
      ).toEqual({ deleted: 1, failed: [] });
      expect(fetcher.mock.calls[2][1]).toMatchObject({
        method: "DELETE",
        headers: { "If-Match": '"v1"' },
      });
    });
    it.each([
      207, 204, 412, 500,
    ])("does not accept COPY %s or fall back to overwrite", async (status) => {
      fetcher
        .mockResolvedValueOnce(
          new Response(null, { headers: { etag: '"v1"' } }),
        )
        .mockResolvedValueOnce(new Response(null, { status }));
      expect((await copyWebDavObject(dav, "a", "b")).error).toBeTruthy();
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    it.each([
      202, 207, 412, 500,
    ])("reports uncertain/failed DELETE %s without retrying unconditionally", async (status) => {
      fetcher.mockResolvedValueOnce(new Response(null, { status }));
      expect((await deleteWebDavPaths(dav, ["a"], '"v1"')).error?.reason).toBe(
        "WEBDAV_DELETE_FAILED",
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });

  describe("S3", () => {
    it("streams a conditional PutObject preserving metadata and never copies destructively", async () => {
      const stream = new ReadableStream<Uint8Array>();
      const send = vi.spyOn(S3Client.prototype, "send");
      send
        .mockImplementationOnce(async () => ({
          Body: { transformToWebStream: () => stream },
          ContentLength: 3,
          ETag: '"v1"',
          ContentType: "image/png",
          CacheControl: "max-age=10",
          ContentDisposition: "inline",
          ContentEncoding: "identity",
          ContentLanguage: "en",
          Metadata: { owner: "test" },
        }))
        .mockImplementationOnce(async () => ({}));
      expect((await copyS3Object(s3, "old/a", "new/a")).data).toEqual({
        success: true,
        sourceEtag: '"v1"',
      });
      expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
      expect(send.mock.calls[1][0]).toBeInstanceOf(PutObjectCommand);
      expect((send.mock.calls[1][0] as PutObjectCommand).input).toMatchObject({
        Bucket: "media",
        Key: "new/a",
        IfNoneMatch: "*",
        Body: stream,
        ContentLength: 3,
        ContentType: "image/png",
        CacheControl: "max-age=10",
        ContentDisposition: "inline",
        ContentEncoding: "identity",
        ContentLanguage: "en",
        Metadata: { owner: "test" },
      });
      expect(
        await (send.mock.contexts[0] as S3Client).config.maxAttempts(),
      ).toBe(1);
      expect(send).toHaveBeenCalledTimes(2);
    });
    it("fails closed on 412 without a delete or unconditional fallback", async () => {
      const send = vi
        .spyOn(S3Client.prototype, "send")
        .mockImplementationOnce(async () => ({
          Body: { transformToWebStream: () => new ReadableStream() },
          ContentLength: 1,
        }))
        .mockRejectedValueOnce(
          Object.assign(new Error("PreconditionFailed"), {
            $metadata: { httpStatusCode: 412 },
          }),
        );
      expect((await copyS3Object(s3, "a", "b")).error?.reason).toBe(
        "S3_COPY_FAILED",
      );
      expect(send).toHaveBeenCalledTimes(2);
    });
    it("does not buffer unknown-length sources or issue a PutObject", async () => {
      const send = vi
        .spyOn(S3Client.prototype, "send")
        .mockImplementationOnce(async () => ({
          Body: { transformToWebStream: vi.fn() },
        }));
      expect((await copyS3Object(s3, "a", "b")).error?.reason).toBe(
        "S3_COPY_FAILED",
      );
      expect(send).toHaveBeenCalledTimes(1);
    });
    it("sends IfMatch on cleanup and limits ambiguous mutation retries", async () => {
      const send = vi
        .spyOn(S3Client.prototype, "send")
        .mockImplementationOnce(async () => ({}));
      expect((await deleteS3Object(s3, "a", '"v1"')).error).toBeNull();
      expect(send.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);
      expect(
        (send.mock.calls[0][0] as DeleteObjectCommand).input,
      ).toMatchObject({ Key: "a", IfMatch: '"v1"' });
      expect(
        await (send.mock.contexts[0] as S3Client).config.maxAttempts(),
      ).toBe(1);
    });
  });
});

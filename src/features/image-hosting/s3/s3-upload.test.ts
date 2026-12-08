import { HeadObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchS3ImageStream, resolveValidatedS3Config, s3ObjectBodyToResponse } from "./s3-upload";

const base = {
  endpoint: "https://s3.example.com/",
  bucket: "blog",
  accessKeyId: "ak",
  secretAccessKey: "sk",
};

describe("resolveValidatedS3Config", () => {
  it("returns null when required fields are missing", () => {
    expect(resolveValidatedS3Config(undefined)).toBeNull();
    expect(resolveValidatedS3Config(null)).toBeNull();
    expect(resolveValidatedS3Config({ ...base, bucket: " " })).toBeNull();
    expect(resolveValidatedS3Config({ ...base, endpoint: "" })).toBeNull();
    expect(resolveValidatedS3Config({ ...base, accessKeyId: null })).toBeNull();
    expect(
      resolveValidatedS3Config({ ...base, secretAccessKey: " " }),
    ).toBeNull();
  });

  it("normalizes trailing slashes and trims optional fields", () => {
    const cfg = resolveValidatedS3Config({
      ...base,
      pathPrefix: "/images/blog/",
      publicUrl: " https://cdn.example.com ",
      pathStyle: true,
    });
    expect(cfg).toEqual({
      endpoint: "https://s3.example.com",
      bucket: "blog",
      region: "",
      accessKeyId: "ak",
      secretAccessKey: "sk",
      pathPrefix: "/images/blog/",
      publicUrl: "https://cdn.example.com",
      pathStyle: true,
    });
  });

  it("defaults region to empty (client maps it to auto) and pathStyle to false", () => {
    const cfg = resolveValidatedS3Config(base);
    expect(cfg?.region).toBe("");
    expect(cfg?.pathStyle).toBe(false);
    expect(cfg?.pathPrefix).toBe("");
    expect(cfg?.publicUrl).toBe("");
  });
});

describe("s3ObjectBodyToResponse", () => {
  const META = {
    contentType: "image/webp",
    contentLength: 11,
    etag: '"abc"',
  };

  function sdkBody(bytes: Uint8Array) {
    return {
      transformToByteArray: async () => bytes,
      transformToWebStream: () => new ReadableStream(),
    };
  }

  it("throws an explicit error when the SDK body is missing (previously a silent 200 with empty body)", async () => {
    await expect(s3ObjectBodyToResponse(undefined, META)).rejects.toThrow(
      /body is empty/i,
    );
    await expect(s3ObjectBodyToResponse(null, META)).rejects.toThrow(
      /body is empty/i,
    );
  });

  it("buffers small objects into complete bytes and keeps metadata headers", async () => {
    const res = await s3ObjectBodyToResponse(
      sdkBody(new TextEncoder().encode("hello-world")),
      META,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("hello-world");
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("content-length")).toBe("11");
    expect(res.headers.get("etag")).toBe('"abc"');
  });

  it("buffers objects with unknown content length instead of streaming them", async () => {
    const res = await s3ObjectBodyToResponse(
      sdkBody(new TextEncoder().encode("bytes")),
      { contentType: "image/png" },
    );
    expect(await res.text()).toBe("bytes");
    expect(res.headers.get("content-length")).toBeNull();
  });

  it("streams large objects via transformToWebStream", async () => {
    const big = new Uint8Array(26 * 1024 * 1024); // > buffer limit (25MB)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(big);
        controller.close();
      },
    });
    const body = {
      transformToByteArray: async () => big,
      transformToWebStream: () => stream,
    };

    const res = await s3ObjectBodyToResponse(body, {
      ...META,
      contentLength: big.byteLength,
    });
    expect(res.body).not.toBeNull();
    const received = await res.arrayBuffer();
    expect(received.byteLength).toBe(big.byteLength);
  });

  it("falls back to buffering when the body has no web-stream transform", async () => {
    const res = await s3ObjectBodyToResponse(
      {
        transformToByteArray: async () =>
          new TextEncoder().encode("only-bytes"),
      },
      { ...META, contentLength: 10 },
    );
    expect(await res.text()).toBe("only-bytes");
  });

  it("throws an explicit error when the body cannot be read at all", async () => {
    await expect(s3ObjectBodyToResponse({}, META)).rejects.toThrow(/not readable/i);
    await expect(
      s3ObjectBodyToResponse({ transformToWebStream: () => undefined }, META),
    ).rejects.toThrow(/not readable/i);
  });
});

describe("S3 authenticated media reads", () => {
  const cfg = resolveValidatedS3Config(base)!;
  const modified = new Date("2026-01-02T03:04:05.000Z");
  const head = {
    ContentType: "video/mp4", ContentLength: 10, ETag: '"version-1"',
    LastModified: modified, $metadata: { httpStatusCode: 200 },
  };
  const body = (value: string) => ({
    transformToByteArray: vi.fn(async () => new TextEncoder().encode(value)),
  });
  afterEach(() => vi.restoreAllMocks());

  it("uses only HEAD and ignores Range without reading any object bytes", async () => {
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue(head as never);
    const result = await fetchS3ImageStream(cfg, "clip.mp4", {
      method: "HEAD", range: "bytes=2-4", ifRange: '"version-1"',
    });
    expect(result.error).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    expect(result.data?.status).toBe(200);
    expect(result.data?.body).toBeNull();
    expect(result.data?.headers.get("content-length")).toBe("10");
    expect(result.data?.headers.get("last-modified")).toBe(modified.toUTCString());
    expect(result.data?.headers.get("accept-ranges")).toBe("bytes");
  });

  it.each([
    ["bytes=2-4", "bytes=2-4", "bytes 2-4/10", "234"],
    ["bytes=8-", "bytes=8-9", "bytes 8-9/10", "89"],
    ["bytes=-3", "bytes=7-9", "bytes 7-9/10", "789"],
  ])("pins and preserves a valid partial read: %s", async (range, sent, returned, value) => {
    const send = vi.spyOn(S3Client.prototype, "send")
      .mockResolvedValueOnce(head as never)
      .mockResolvedValueOnce({ ...head, ContentLength: value.length,
        ContentRange: returned, Body: body(value), $metadata: { httpStatusCode: 206 },
      } as never);
    const result = await fetchS3ImageStream(cfg, "clip.mp4", { range, ifRange: '"version-1"' });
    expect(result.error).toBeNull();
    expect(send.mock.calls[1][0]).toBeInstanceOf(GetObjectCommand);
    expect(send.mock.calls[1][0].input).toMatchObject({
      Range: sent, IfMatch: '"version-1"', Bucket: "blog", Key: "clip.mp4",
    });
    expect(result.data?.status).toBe(206);
    expect(result.data?.headers.get("content-range")).toBe(returned);
    expect(await result.data?.text()).toBe(value);
  });

  it("returns 416 metadata without sending a body GET for an unsatisfiable range", async () => {
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue(head as never);
    const result = await fetchS3ImageStream(cfg, "clip.mp4", { range: "bytes=10-" });
    expect(result.data?.status).toBe(416);
    expect(result.data?.headers.get("content-range")).toBe("bytes */10");
    expect(result.data?.headers.get("content-length")).toBe("0");
    expect(result.data?.body).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['"old"', 'W/"version-1"', "invalid", "Thu, 01 Jan 2026 00:00:00 GMT"])(
    "ignores Range on a mismatching If-Range %s", async (ifRange) => {
      const send = vi.spyOn(S3Client.prototype, "send")
        .mockResolvedValueOnce(head as never)
        .mockResolvedValueOnce({ ...head, Body: body("0123456789") } as never);
      const result = await fetchS3ImageStream(cfg, "clip.mp4", { range: "bytes=2-4", ifRange });
      expect(result.data?.status).toBe(200);
      expect(send.mock.calls[1][0].input).toEqual({ Bucket: "blog", Key: "clip.mp4" });
      expect(await result.data?.text()).toBe("0123456789");
    },
  );

  it("accepts a matching modification date and pins the metadata version", async () => {
    const send = vi.spyOn(S3Client.prototype, "send")
      .mockResolvedValueOnce({ ...head, ETag: undefined } as never)
      .mockResolvedValueOnce({ ...head, ContentLength: 3, ContentRange: "bytes 2-4/10",
        Body: body("234"), $metadata: { httpStatusCode: 206 },
      } as never);
    const result = await fetchS3ImageStream(cfg, "clip.mp4", {
      range: "bytes=2-4", ifRange: modified.toUTCString(),
    });
    expect(result.data?.status).toBe(206);
    expect(send.mock.calls[1][0].input).toMatchObject({ IfUnmodifiedSince: modified });
  });

  it.each(["bytes=2-3,7-8", "bytes=-0", "bytes=9007199254740992-"])(
    "ignores unsupported or unsafe range syntax %s", async (range) => {
      const send = vi.spyOn(S3Client.prototype, "send")
        .mockResolvedValue({ ...head, Body: body("0123456789") } as never);
      expect((await fetchS3ImageStream(cfg, "clip.mp4", { range })).data?.status).toBe(200);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].input).toEqual({ Bucket: "blog", Key: "clip.mp4" });
    },
  );

  it("preserves an origin that ignores Range as full 200", async () => {
    vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce(head as never)
      .mockResolvedValueOnce({ ...head, Body: body("0123456789") } as never);
    const result = await fetchS3ImageStream(cfg, "clip.mp4", { range: "bytes=2-4" });
    expect(result.data?.status).toBe(200);
    expect(result.data?.headers.get("content-range")).toBeNull();
    expect(await result.data?.text()).toBe("0123456789");
  });

  it.each([
    { ContentRange: "bytes 3-5/10", ContentLength: 3 },
    { ContentRange: "bytes 2-4/10", ContentLength: 2 },
    { ContentRange: undefined, ContentLength: 3 },
  ])("rejects inconsistent partial metadata without claiming success", async (partial) => {
    vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce(head as never)
      .mockResolvedValueOnce({ ...head, ...partial, Body: body("234"),
        $metadata: { httpStatusCode: 206 },
      } as never);
    expect((await fetchS3ImageStream(cfg, "clip.mp4", { range: "bytes=2-4" })).error?.reason)
      .toBe("S3_FETCH_FAILED");
  });

  it("falls back to full current bytes once when the HEAD version changes before GET", async () => {
    const changed = Object.assign(new Error("PreconditionFailed"), { name: "PreconditionFailed", $metadata: { httpStatusCode: 412 } });
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce(head as never)
      .mockRejectedValueOnce(changed)
      .mockResolvedValueOnce({ ...head, ContentLength: 4, ETag: '"version-2"',
        LastModified: new Date("2026-01-03T00:00:00Z"), Body: body("NEW!"),
      } as never);
    const result = await fetchS3ImageStream(cfg, "clip.mp4", { range: "bytes=2-4", ifRange: '"version-1"' });
    expect(result.error).toBeNull();
    expect(result.data?.status).toBe(200);
    expect(await result.data?.text()).toBe("NEW!");
    expect(result.data?.headers.get("etag")).toBe('"version-2"');
    expect(result.data?.headers.get("content-length")).toBe("4");
    expect(result.data?.headers.get("content-range")).toBeNull();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][0].input).toEqual({ Bucket: "blog", Key: "clip.mp4" });
  });

  it("rejects a truncated buffer and preserves non-precondition failures", async () => {
    await expect(s3ObjectBodyToResponse(body("short"), { contentLength: 10 }))
      .rejects.toThrow("length does not match");
    vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce(head as never)
      .mockRejectedValueOnce(new Error("PreconditionFailed"));
    expect((await fetchS3ImageStream(cfg, "clip.mp4", { range: "bytes=2-4" })).error?.reason)
      .toBe("S3_FETCH_FAILED");
  });
});

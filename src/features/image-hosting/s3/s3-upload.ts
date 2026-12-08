// Cloudflare Workers polyfill — AWS SDK v3 calls process.emitWarning
// which does not exist in the Workers runtime.
if (typeof globalThis.process === "undefined") {
  (globalThis as unknown as Record<string, unknown>).process = {
    emitWarning() {},
  };
} else if (typeof globalThis.process.emitWarning !== "function") {
  Object.defineProperty(globalThis.process, "emitWarning", {
    value: () => {},
    writable: true,
    configurable: true,
  });
}

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  matchesIfRange,
  parseByteRange,
  resolveByteRange,
} from "@/features/media/utils/byte-range";
import { err, ok, type Result } from "@/lib/errors";

export interface S3Config {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathPrefix: string;
  publicUrl: string;
  pathStyle?: boolean;
}

/** @deprecated Use S3Config */
export type S3UploadConfig = S3Config;

/**
 * 从系统配置的 imageHosting.s3 段解析出可用的 S3 连接配置。
 * 所有路径（编辑器上传、媒体库管理、图床代理读取、审查后清理）必须共用此函数，
 * 确保 region/pathStyle 等默认值完全一致 —— 各处默认值不一致会导致
 * 上传与读取使用不同的签名作用域（region），从而出现"上传成功但代理读取 502"。
 */
export function resolveValidatedS3Config(
  s3:
    | {
        endpoint?: string | null;
        bucket?: string | null;
        region?: string | null;
        accessKeyId?: string | null;
        secretAccessKey?: string | null;
        pathPrefix?: string | null;
        publicUrl?: string | null;
        pathStyle?: boolean | null;
      }
    | undefined
    | null,
): S3Config | null {
  const endpoint = s3?.endpoint?.trim();
  const bucket = s3?.bucket?.trim();
  const accessKeyId = s3?.accessKeyId?.trim();
  const secretAccessKey = s3?.secretAccessKey?.trim();
  if (!s3 || !endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    bucket,
    // 留空时由 createS3Client 统一映射为 "auto"，与已验证可用的上传路径一致
    region: s3.region?.trim() || "",
    accessKeyId,
    secretAccessKey,
    pathPrefix: s3.pathPrefix?.trim() || "",
    publicUrl: s3.publicUrl?.trim() || "",
    pathStyle: s3.pathStyle ?? false,
  };
}

export interface S3UploadInput {
  key: string;
  body: ArrayBuffer;
  contentType: string;
}

function createS3Client(cfg: S3Config, maxAttempts?: number): S3Client {
  return new S3Client({
    ...(maxAttempts ? { maxAttempts } : {}),
    region: cfg.region?.trim() || "auto",
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    forcePathStyle: cfg.pathStyle ?? true,
  });
}

function encodeObjectKey(key: string): string {
  return key.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

function buildPublicUrl(cfg: S3Config, key: string): string {
  const base = (
    cfg.publicUrl?.trim() || `${cfg.endpoint.replace(/\/+$/, "")}/${cfg.bucket}`
  ).replace(/\/+$/, "");
  return `${base}/${encodeObjectKey(key)}`;
}

// ── Upload ────────────────────────────────────────────────────

export type S3UploadResult = Result<
  { url: string; remoteVersion?: string },
  { reason: "PROVIDER_REQUEST_FAILED"; message: string }
>;

export async function uploadToS3(
  cfg: S3UploadConfig,
  input: S3UploadInput,
): Promise<S3UploadResult> {
  try {
    const client = createS3Client(cfg);

    const uploaded = await client.send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: input.key,
        Body: new Uint8Array(input.body),
        ContentType: input.contentType,
      }),
    );

    return ok({
      url: buildPublicUrl(cfg, input.key),
      remoteVersion:
        uploaded.ETag && !/^W\//i.test(uploaded.ETag)
          ? uploaded.ETag
          : undefined,
    });
  } catch (error) {
    return err({
      reason: "PROVIDER_REQUEST_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Authenticated Read (proxy upstream) ───────────────────────

/** 超过该大小的对象改用流式转发，避免缓冲占用过多 Worker 内存 */
const S3_PROXY_BUFFER_LIMIT_BYTES = 25 * 1024 * 1024;

interface S3BodyLike {
  transformToByteArray?: () => Promise<Uint8Array>;
  transformToWebStream?: () => unknown;
}

export interface S3ReadOptions {
  method?: "GET" | "HEAD";
  range?: string | null;
  ifRange?: string | null;
}

interface S3ObjectResponseMeta {
  contentType?: string;
  contentLength?: number;
  etag?: string;
  lastModified?: Date;
  contentRange?: string;
  status?: 200 | 206;
}

function s3ObjectHeaders(meta: S3ObjectResponseMeta): Headers {
  const headers = new Headers({ "accept-ranges": "bytes" });
  if (meta.contentType) headers.set("content-type", meta.contentType);
  if (meta.contentLength != null) {
    if (!Number.isSafeInteger(meta.contentLength) || meta.contentLength < 0)
      throw new Error("Invalid S3 object length");
    headers.set("content-length", String(meta.contentLength));
  }
  if (meta.etag) headers.set("etag", meta.etag);
  if (meta.lastModified) {
    if (!Number.isFinite(meta.lastModified.getTime()))
      throw new Error("Invalid S3 object modification date");
    headers.set("last-modified", meta.lastModified.toUTCString());
  }
  if (meta.contentRange) headers.set("content-range", meta.contentRange);
  return headers;
}

/** Convert the SDK body without silently returning a successful empty object. */
export async function s3ObjectBodyToResponse(
  body: unknown,
  meta: S3ObjectResponseMeta,
): Promise<Response> {
  if (!body || typeof body !== "object") {
    throw new Error("S3 object body is empty");
  }

  const headers = s3ObjectHeaders(meta);
  const status = meta.status ?? 200;
  const sdkBody = body as S3BodyLike;
  const withinBufferLimit =
    meta.contentLength == null ||
    meta.contentLength <= S3_PROXY_BUFFER_LIMIT_BYTES;

  if (withinBufferLimit && typeof sdkBody.transformToByteArray === "function") {
    const bytes = await sdkBody.transformToByteArray();
    if (meta.contentLength != null && bytes.byteLength !== meta.contentLength)
      throw new Error("S3 object body length does not match metadata");
    return new Response(bytes as unknown as BodyInit, { status, headers });
  }

  if (typeof sdkBody.transformToWebStream === "function") {
    const stream = sdkBody.transformToWebStream();
    if (stream) {
      return new Response(stream as ReadableStream, { status, headers });
    }
  }

  throw new Error("S3 object body is not readable");
}

/** SigV4 reads never use a public URL or forward viewer credentials. */
export async function fetchS3ImageStream(
  cfg: S3Config,
  key: string,
  options: S3ReadOptions = {},
): Promise<Result<Response, { reason: string; message: string }>> {
  try {
    const client = createS3Client(cfg);
    const isHead = options.method === "HEAD";
    const parsedRange = !isHead && options.range
      ? parseByteRange(options.range)
      : null;
    let selectedRange: { start: number; end: number; length: number } | null = null;
    let expectedSize: number | undefined;
    let condition: { IfMatch?: string; IfUnmodifiedSince?: Date } = {};
    if (isHead || parsedRange) {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }),
      );
      const headers = s3ObjectHeaders({
        contentType: head.ContentType,
        contentLength: head.ContentLength,
        etag: head.ETag,
        lastModified: head.LastModified,
      });
      // Range only modifies GET. HEAD never downloads or buffers object bytes.
      if (isHead) return ok(new Response(null, { status: 200, headers }));
      if (matchesIfRange(options.ifRange ?? null, head.ETag, head.LastModified)) {
        if (head.ContentLength == null)
          throw new Error("S3 range metadata is missing object length");
        expectedSize = head.ContentLength;
        selectedRange = resolveByteRange(parsedRange, expectedSize);
        if (!selectedRange) {
          headers.set("content-range", `bytes */${expectedSize}`);
          headers.set("content-length", "0");
          return ok(new Response(null, { status: 416, headers }));
        }
        // Pin the GET to the version used to decide satisfiability/If-Range.
        if (head.ETag && !/^W\//i.test(head.ETag))
          condition = { IfMatch: head.ETag };
        else if (head.LastModified)
          condition = { IfUnmodifiedSince: head.LastModified };
        else throw new Error("S3 range metadata has no version validator");
      }
    }

    const getObject = () => client.send(
      new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        ...(selectedRange
          ? { Range: `bytes=${selectedRange.start}-${selectedRange.end}`, ...condition }
          : {}),
      }),
    );
    let res: Awaited<ReturnType<typeof getObject>>;
    try {
      res = await getObject();
    } catch (error) {
      const failure = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (!selectedRange || (failure?.$metadata?.httpStatusCode !== 412 && failure?.name !== "PreconditionFailed"))
        throw error;
      selectedRange = null;
      // The validator changed after HEAD: retry once without Range/old conditions.
      res = await getObject();
    }
    const upstreamStatus = res.$metadata.httpStatusCode ?? 200;
    if (upstreamStatus !== 200 && upstreamStatus !== 206)
      throw new Error("Unexpected S3 object status");
    if (upstreamStatus === 206) {
      const expectedContentRange = selectedRange
        ? `bytes ${selectedRange.start}-${selectedRange.end}/${expectedSize}`
        : null;
      if (
        !selectedRange ||
        res.ContentRange !== expectedContentRange ||
        res.ContentLength !== selectedRange.length
      ) throw new Error("Invalid S3 partial object metadata");
    } else if (res.ContentRange) {
      throw new Error("Unexpected S3 full object Content-Range");
    }

    return ok(await s3ObjectBodyToResponse(res.Body, {
      contentType: res.ContentType,
      contentLength: res.ContentLength,
      etag: res.ETag,
      lastModified: res.LastModified,
      contentRange: upstreamStatus === 206 ? res.ContentRange : undefined,
      status: upstreamStatus,
    }));
  } catch (error) {
    return err({
      reason: "S3_FETCH_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── List Objects ──────────────────────────────────────────────
// NOTE: All keys/prefixes in this module are FULL bucket-relative paths.
// `cfg.pathPrefix` is treated as a regular visible folder, never prepended
// implicitly — this keeps the media library in true sync with real storage.

export interface S3ListObjectsResult {
  objects: Array<{ key: string; size: number; lastModified: string }>;
  prefixes: string[];
  isTruncated: boolean;
  nextContinuationToken?: string;
}

export async function listS3Objects(
  cfg: S3Config,
  options: {
    prefix?: string;
    delimiter?: string;
    continuationToken?: string;
    maxKeys?: number;
  } = {},
): Promise<
  Result<S3ListObjectsResult, { reason: "S3_LIST_FAILED"; message: string }>
> {
  try {
    const client = createS3Client(cfg);

    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: cfg.bucket,
        Prefix: options.prefix || undefined,
        Delimiter: options.delimiter || undefined,
        ContinuationToken: options.continuationToken || undefined,
        MaxKeys: options.maxKeys ?? 1000,
      }),
    );

    const objects = (response.Contents ?? []).map((o) => ({
      key: o.Key ?? "",
      size: o.Size ?? 0,
      lastModified: o.LastModified?.toISOString() ?? "",
    }));

    const prefixes = (response.CommonPrefixes ?? [])
      .map((p) => (p.Prefix ?? "").replace(/\/$/, ""))
      .filter(Boolean);

    return ok({
      objects,
      prefixes,
      isTruncated: response.IsTruncated ?? false,
      nextContinuationToken: response.NextContinuationToken,
    });
  } catch (error) {
    return err({
      reason: "S3_LIST_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Delete Object ─────────────────────────────────────────────

export async function deleteS3Object(
  cfg: S3Config,
  key: string,
  ifMatch?: string,
): Promise<
  Result<{ success: boolean }, { reason: "S3_DELETE_FAILED"; message: string }>
> {
  try {
    const client = createS3Client(cfg, ifMatch ? 1 : undefined);

    await client.send(
      new DeleteObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        ...(ifMatch ? { IfMatch: ifMatch } : {}),
      }),
    );

    return ok({ success: true });
  } catch (error) {
    return err({
      reason: "S3_DELETE_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Batch Delete ──────────────────────────────────────────────

export async function deleteS3Objects(
  cfg: S3Config,
  keys: string[],
): Promise<
  Result<{ deleted: number }, { reason: "S3_DELETE_FAILED"; message: string }>
> {
  let deleted = 0;
  for (const key of keys) {
    const result = await deleteS3Object(cfg, key);
    if (result.error) return result;
    deleted++;
  }
  return ok({ deleted });
}

/** Copy without replacing a destination, leaving source deletion to the caller. */
export async function copyS3Object(
  cfg: S3Config,
  oldKey: string,
  newKey: string,
): Promise<
  Result<
    { success: boolean; sourceEtag?: string },
    { reason: string; message: string }
  >
> {
  try {
    // Do not replay a streamed conditional mutation after an ambiguous response.
    const client = createS3Client(cfg, 1);
    const source = await client.send(
      new GetObjectCommand({ Bucket: cfg.bucket, Key: oldKey }),
    );
    if (!source.Body || source.ContentLength == null) {
      return err({
        reason: "S3_COPY_FAILED",
        message: "Source body or length unavailable",
      });
    }
    // A conditional PUT is supported by the installed SDK. Stream the source;
    // never buffer a potentially large media-library object just to move it.
    await client.send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: newKey,
        Body: source.Body.transformToWebStream(),
        ContentLength: source.ContentLength,
        ContentType: source.ContentType,
        CacheControl: source.CacheControl,
        ContentDisposition: source.ContentDisposition,
        ContentEncoding: source.ContentEncoding,
        ContentLanguage: source.ContentLanguage,
        Expires: source.Expires,
        Metadata: source.Metadata,
        IfNoneMatch: "*",
      }),
    );
    return ok({ success: true, sourceEtag: source.ETag });
  } catch (error) {
    return err({
      reason: "S3_COPY_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Rename Object (Copy + Delete) ────────────────────────────

export async function renameS3Object(
  cfg: S3Config,
  oldKey: string,
  newKey: string,
): Promise<
  Result<{ success: boolean }, { reason: "S3_RENAME_FAILED"; message: string }>
> {
  try {
    const client = createS3Client(cfg);

    await client.send(
      new CopyObjectCommand({
        Bucket: cfg.bucket,
        CopySource: `/${cfg.bucket}/${encodeObjectKey(oldKey)}`,
        Key: newKey,
      }),
    );

    await client.send(
      new DeleteObjectCommand({
        Bucket: cfg.bucket,
        Key: oldKey,
      }),
    );

    return ok({ success: true });
  } catch (error) {
    return err({
      reason: "S3_RENAME_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Move Object (Copy + Delete) ──────────────────────────────

export async function moveS3Object(
  cfg: S3Config,
  oldKey: string,
  newKey: string,
): Promise<
  Result<{ success: boolean }, { reason: "S3_MOVE_FAILED"; message: string }>
> {
  try {
    const client = createS3Client(cfg);

    await client.send(
      new CopyObjectCommand({
        Bucket: cfg.bucket,
        CopySource: `/${cfg.bucket}/${encodeObjectKey(oldKey)}`,
        Key: newKey,
      }),
    );

    await client.send(
      new DeleteObjectCommand({
        Bucket: cfg.bucket,
        Key: oldKey,
      }),
    );

    return ok({ success: true });
  } catch (error) {
    return err({
      reason: "S3_MOVE_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── List All Keys (for folder operations) ─────────────────────

export async function listAllS3Keys(
  cfg: S3Config,
  prefix: string,
): Promise<Result<string[], { reason: "S3_LIST_FAILED"; message: string }>> {
  try {
    const allKeys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const result = await listS3Objects(cfg, {
        prefix,
        continuationToken,
      });
      if (result.error)
        return err({ reason: "S3_LIST_FAILED", message: result.error.message });
      allKeys.push(...result.data.objects.map((o) => o.key));
      continuationToken = result.data.nextContinuationToken;
    } while (continuationToken);

    return ok(allKeys);
  } catch (error) {
    return err({
      reason: "S3_LIST_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ── Batch Move Objects ────────────────────────────────────────

export async function moveS3Objects(
  cfg: S3Config,
  keys: Array<{ oldKey: string; newKey: string }>,
): Promise<
  Result<{ moved: number }, { reason: "S3_MOVE_FAILED"; message: string }>
> {
  let moved = 0;
  for (const { oldKey, newKey } of keys) {
    const result = await moveS3Object(cfg, oldKey, newKey);
    if (result.error)
      return err({ reason: "S3_MOVE_FAILED", message: result.error.message });
    moved++;
  }
  return ok({ moved });
}

// ── Upload for Media Library ──────────────────────────────────

export async function uploadToS3ForMediaLibrary(
  cfg: S3Config,
  file: File,
  folder: string,
): Promise<
  Result<
    {
      key: string;
      url: string;
      fileName: string;
      mimeType: string;
      sizeInBytes: number;
      remoteVersion?: string;
    },
    { reason: "S3_UPLOAD_FAILED"; message: string }
  >
> {
  try {
    const ext = file.name.split(".").pop() || "bin";
    const baseName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    // `folder` is the exact destination shown in the media library (bucket-relative).
    const objectKey = [folder, baseName].filter(Boolean).join("/");

    const result = await uploadToS3(cfg, {
      key: objectKey,
      body: await file.arrayBuffer(),
      contentType: file.type || "application/octet-stream",
    });

    if (result.error) {
      return err({ reason: "S3_UPLOAD_FAILED", message: result.error.message });
    }

    return ok({
      key: objectKey,
      url: result.data.url,
      remoteVersion: result.data.remoteVersion,
      fileName: file.name,
      mimeType: file.type,
      sizeInBytes: file.size,
    });
  } catch (error) {
    return err({
      reason: "S3_UPLOAD_FAILED",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

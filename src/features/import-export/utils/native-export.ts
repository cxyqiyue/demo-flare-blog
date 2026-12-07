import { resolveProxiedMedia } from "@/features/media/service/link-access.service";
import { getContentTypeFromKey } from "@/features/media/utils/media.utils";
import {
  collectManagedMediaReferences,
  controlledMediaUrl,
  directMediaUrlKey,
  type ManagedMediaReference,
  mediaIdentityKey,
  normalizeMediaIdentity,
  parseManagedMediaUrl,
  replaceMediaUrlReferences,
} from "@/features/media/utils/post-media-access";
import { getDb } from "@/lib/db";
import { serverEnv } from "@/lib/env/server.env";
import { readArchiveRows } from "../data/native-export.data";
import type { StartExportInput } from "../import-export.schema";
import type { ArchiveMedia } from "../native-archive.schema";
import { validateNativeArchive } from "../native-archive.schema";
import { isPrivateTaskStorageKey } from "../private-storage";
import { buildZip, ZIP_BUDGET } from "./zip";

export function collectArchiveMediaReferences(
  content: unknown,
  media: readonly ManagedMediaReference[],
  origins: readonly string[],
) {
  const references = collectManagedMediaReferences(content, media, origins);
  const known = new Set(
    media.flatMap((item) => {
      const identity = normalizeMediaIdentity(item.provider, item.key);
      return identity ? [mediaIdentityKey(identity)] : [];
    }),
  );
  for (const [key, identity] of references) {
    const trimmed = {
      ...identity,
      key: identity.key.replace(/[),.;\]]+$/, ""),
    };
    if (
      !known.has(key) &&
      trimmed.key !== identity.key &&
      references.has(mediaIdentityKey(trimmed))
    )
      references.delete(key);
  }
  return references;
}

export function mapArchiveStrings<T>(
  value: T,
  replace: (url: string) => string,
): T {
  if (typeof value === "string")
    return replaceMediaUrlReferences(value, replace) as T;
  if (Array.isArray(value))
    return value.map((child) => mapArchiveStrings(child, replace)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        mapArchiveStrings(child, replace),
      ]),
    ) as T;
  return value;
}

export function archiveUrlMapper(
  media: readonly ManagedMediaReference[],
  origins: readonly string[],
  target: (media: ManagedMediaReference) => string,
) {
  const identities = new Map<string, ManagedMediaReference>();
  const direct = new Map<string, ManagedMediaReference>();
  for (const item of media) {
    const identity = normalizeMediaIdentity(item.provider, item.key);
    if (identity) identities.set(mediaIdentityKey(identity), item);
    const url = directMediaUrlKey(item.url);
    if (url) direct.set(url, item);
  }
  return (url: string) => {
    const identity = parseManagedMediaUrl(url, origins);
    const item =
      (identity ? identities.get(mediaIdentityKey(identity)) : undefined) ??
      direct.get(directMediaUrlKey(url) ?? "");
    return item ? target(item) : url;
  };
}

export async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array> {
  if (!body) throw new Error("Missing archive media body");
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > limit) throw new Error("Archive media size budget exceeded");
      chunks.push(next.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** No channel configuration, credential, password hash/cipher or role enters this DTO. */
export async function createNativeExport(env: Env, input: StartExportInput) {
  const db = getDb(env);
  const { archive, media: records } = await readArchiveRows(db, input);
  const settings = serverEnv(env);
  archive.origins = [
    ...new Set(
      [settings.DOMAIN, settings.CDN_DOMAIN]
        .filter((value): value is string => !!value)
        .map((value) =>
          value.includes("://")
            ? new URL(value).origin
            : new URL(`https://${value}`).origin,
        ),
    ),
  ];
  const documents = [
    ...archive.posts.flatMap((post) => [
      post.contentJson,
      post.publicContentJson,
      post.publicSnapshotJson,
      post.title,
      post.summary,
    ]),
    ...archive.comments.map((comment) => comment.content),
  ];
  const references = collectArchiveMediaReferences(
    documents,
    records,
    archive.origins,
  );
  const byIdentity = new Map(
    records.flatMap((record) => {
      const identity = normalizeMediaIdentity(record.provider, record.key);
      return identity ? [[mediaIdentityKey(identity), record] as const] : [];
    }),
  );
  const aliases: ManagedMediaReference[] = [];
  const files: Record<string, Uint8Array | string> = Object.create(null);
  let total = 0;
  for (const [identityKey, identity] of references) {
    if (identity.provider === "r2" && isPrivateTaskStorageKey(identity.key))
      throw new Error("Task archives cannot be included as Post media");
    const record = byIdentity.get(identityKey);
    const source = record ?? { ...identity, url: controlledMediaUrl(identity) };
    aliases.push(source);
    const id = `m${archive.media.length + 1}`;
    const suffix =
      /\.([a-z0-9]{1,10})$/i
        .exec(record?.fileName ?? identity.key)?.[1]
        ?.toLowerCase() ?? "bin";
    let body: ReadableStream<Uint8Array> | null;
    if (identity.provider === "r2") {
      const object = await env.R2.get(identity.key);
      if (!object)
        throw new Error(`Missing archive media: ${controlledMediaUrl(source)}`);
      if (object.size > ZIP_BUDGET.entryBytes)
        throw new Error("Archive media size budget exceeded");
      body = object.body;
    } else {
      const response = await resolveProxiedMedia(
        {
          db,
          env,
          executionCtx: {
            waitUntil: () => undefined,
          } as unknown as ExecutionContext,
        },
        source.provider,
        source.key,
        record?.providerIdentity,
      );
      if (response.error)
        throw new Error(`Cannot archive media: ${response.error.reason}`);
      body = response.data.body;
    }
    const bytes = await readBoundedBody(
      body,
      Math.min(ZIP_BUDGET.entryBytes, ZIP_BUDGET.totalBytes - total),
    );
    total += bytes.byteLength;
    const entry: ArchiveMedia = {
      id,
      provider: source.provider,
      key: source.key,
      path: `media/${id}.${suffix}`,
      fileName: record?.fileName ?? identity.key.split("/").pop()!,
      mimeType:
        record?.mimeType ??
        getContentTypeFromKey(identity.key) ??
        "application/octet-stream",
      sizeInBytes: bytes.length,
      createdAt: record?.createdAt.toISOString() ?? new Date().toISOString(),
    };
    archive.media.push(entry);
    files[entry.path] = bytes;
  }
  const rewrite = archiveUrlMapper(
    aliases,
    archive.origins,
    controlledMediaUrl,
  );
  for (const post of archive.posts) {
    post.contentJson = mapArchiveStrings(post.contentJson, rewrite);
    post.publicContentJson = mapArchiveStrings(post.publicContentJson, rewrite);
    post.publicSnapshotJson = mapArchiveStrings(
      post.publicSnapshotJson,
      rewrite,
    );
    post.title = mapArchiveStrings(post.title, rewrite);
    post.summary = mapArchiveStrings(post.summary, rewrite);
  }
  for (const comment of archive.comments)
    comment.content = mapArchiveStrings(comment.content, rewrite);
  validateNativeArchive(archive);
  files["backup.json"] = JSON.stringify(archive);
  files["manifest.json"] = JSON.stringify({
    version: "2.0",
    exportedAt: new Date().toISOString(),
    postCount: archive.posts.length,
    generator: "blog-cms",
  });
  return {
    bytes: buildZip(files),
    postCount: archive.posts.length,
    warnings: [] as string[],
  };
}

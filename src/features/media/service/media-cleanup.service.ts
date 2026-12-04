import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq, sql } from "drizzle-orm";
import * as ConfigService from "@/features/config/service/config.service";
import * as Discord from "@/features/image-hosting/channels/discord";
import * as HuggingFace from "@/features/image-hosting/channels/huggingface";
import * as Telegram from "@/features/image-hosting/channels/telegram";
import * as WebDav from "@/features/image-hosting/channels/webdav";
import {
  deleteS3Object,
  resolveValidatedS3Config,
} from "@/features/image-hosting/s3/s3-upload";
import { MediaTable } from "@/lib/db/schema/media.table";
import type { MediaDeletionLedger } from "@/lib/db/schema/media-references.table";
import { err, ok, type Result } from "@/lib/errors";
import type { Media } from "../data/media.data";
import * as References from "../data/media-references.data";
import { telegramMessageId } from "../utils/media-references";
import { normalizeMediaIdentity } from "../utils/post-media-access";
import { mediaOwnOrigins } from "./post-media-access.service";

type Config = Awaited<ReturnType<typeof ConfigService.getSystemConfig>>;
type Context = DbContext & { executionCtx: ExecutionContext };
const ABSENT = "__media_remote_absent__";

/** Only a digest is persisted; credentials never become ledger data or errors. */
export async function mediaProviderIdentity(
  env: Env,
  provider: string,
  config?: Config,
): Promise<string | null> {
  const ih = config?.imageHosting;
  let scope: unknown[];
  switch (provider === "r2-native" ? "r2" : provider) {
    case "r2":
      scope = [
        "r2",
        env.DOMAIN ?? null,
        (env as Env & { CDN_DOMAIN?: string }).CDN_DOMAIN ?? null,
      ];
      break;
    case "s3": {
      const cfg = resolveValidatedS3Config(ih?.s3);
      if (!cfg) return null;
      scope = [
        "s3",
        cfg.endpoint,
        cfg.bucket,
        cfg.region,
        cfg.pathStyle,
        cfg.accessKeyId,
      ];
      break;
    }
    case "huggingface":
      if (!ih?.huggingface?.repo?.trim() || !ih.huggingface.token?.trim())
        return null;
      scope = [
        "huggingface",
        ih.huggingface.repo.trim(),
        ih.huggingface.token.trim(),
      ];
      break;
    case "webdav":
      if (!ih?.webdav?.baseUrl?.trim()) return null;
      scope = [
        "webdav",
        ih.webdav.baseUrl.trim().replace(/\/+$/, ""),
        ih.webdav.username ?? "",
        ih.webdav.password ?? "",
      ];
      break;
    case "telegram":
      if (!ih?.telegram?.botToken?.trim() || !ih.telegram.chatId?.trim())
        return null;
      scope = [
        "telegram",
        ih.telegram.chatId.trim(),
        ih.telegram.botToken.trim(),
        ih.telegram.proxyUrl ?? "",
      ];
      break;
    case "discord":
      if (!ih?.discord?.botToken?.trim() || !ih.discord.channelId?.trim())
        return null;
      scope = [
        "discord",
        ih.discord.channelId.trim(),
        ih.discord.botToken.trim(),
        ih.discord.proxyUrl ?? "",
      ];
      break;
    default:
      return null;
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(scope)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Metadata only; a missing/weak version never becomes an unconditional DELETE. */
export async function captureMediaRemoteVersion(
  context: Context,
  provider: string,
  key: string,
  config: Config | undefined,
): Promise<string | null> {
  if (provider === "r2") {
    const object = await context.env.R2.head(key);
    return object ? object.version || null : ABSENT;
  }
  const ih = config?.imageHosting;
  if (provider === "s3") {
    const cfg = resolveValidatedS3Config(ih?.s3);
    if (!cfg) return null;
    const client = new S3Client({
      region: cfg.region?.trim() || "auto",
      endpoint: cfg.endpoint,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
      forcePathStyle: cfg.pathStyle ?? true,
      maxAttempts: 1,
    });
    try {
      const object = await client.send(
        new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }),
      );
      return strongEtag(object.ETag);
    } catch (error) {
      return (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode === 404
        ? ABSENT
        : null;
    } finally {
      client.destroy();
    }
  }
  if (provider === "webdav" && ih?.webdav?.baseUrl) {
    const cfg = ih.webdav;
    const response = await fetch(WebDav.buildWebDavUrl(cfg, key), {
      method: "HEAD",
      redirect: "error",
      headers: cfg.username
        ? {
            Authorization: `Basic ${btoa(`${cfg.username}:${cfg.password || ""}`)}`,
          }
        : {},
    });
    return response.status === 404
      ? ABSENT
      : response.ok
        ? strongEtag(response.headers.get("etag"))
        : null;
  }
  if (
    provider === "huggingface" &&
    ih?.huggingface?.repo &&
    ih.huggingface.token
  ) {
    const cfg = ih.huggingface;
    const headers = { Authorization: `Bearer ${cfg.token}` };
    const response = await fetch(
      `https://huggingface.co/api/datasets/${cfg.repo}/revision/main`,
      { headers, redirect: "error" },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { sha?: unknown };
    if (typeof body.sha !== "string" || !/^[a-f0-9]{40}$/i.test(body.sha))
      return null;
    const encodedKey = key.split("/").map(encodeURIComponent).join("/");
    const object = await fetch(
      `https://huggingface.co/datasets/${cfg.repo}/resolve/${body.sha}/${encodedKey}`,
      { method: "HEAD", headers, redirect: "follow" },
    );
    return object.status === 404 ? ABSENT : object.ok ? body.sha : null;
  }
  // Message APIs lack conditional deletion. Their registered canonical target is pinned instead.
  return provider === "telegram" || provider === "discord"
    ? "registered-message"
    : null;
}

function strongEtag(value: string | null | undefined): string | null {
  return value && !/^W\//i.test(value) ? value : null;
}

export function mediaSourceGuard(source: Media | undefined, key: string) {
  return source
    ? sql`EXISTS (SELECT 1 FROM media WHERE id = ${source.id} AND key = ${source.key} AND provider = ${source.provider} AND url = ${source.url} AND file_name = ${source.fileName} AND provider_identity IS ${source.providerIdentity})`
    : sql`NOT EXISTS (SELECT 1 FROM media WHERE key = ${key})`;
}

/** A message delete cannot remove other registered attachments/handles as a side effect. */
export async function uniqueRegisteredMessage(
  db: DB,
  provider: string,
  key: string,
): Promise<Media | undefined> {
  const identity = normalizeMediaIdentity(provider, key);
  const message =
    provider === "telegram"
      ? telegramMessageId(provider, key)
      : identity?.key.split(":")[0];
  if (!identity || !message) return undefined;
  const rows = await db
    .select()
    .from(MediaTable)
    .where(eq(MediaTable.provider, provider));
  const owners = rows.filter((row) => {
    const other = normalizeMediaIdentity(provider, row.key);
    const otherMessage =
      provider === "telegram"
        ? telegramMessageId(provider, row.key)
        : other?.key.split(":")[0];
    return other?.key === identity.key || otherMessage === message;
  });
  return owners.length === 1 && owners[0].key === key ? owners[0] : undefined;
}

export async function reserveMediaCleanup(
  context: Context,
  input: {
    provider: string;
    key: string;
    url: string;
    media?: Media;
    operation?: "delete" | "move";
    targetKey?: string;
    targetUrl?: string;
    version?: string;
    expectedRemoteIdentity?: string | null;
  },
): Promise<Result<MediaDeletionLedger, { reason: string }>> {
  const config =
    input.provider === "r2"
      ? undefined
      : await ConfigService.getSystemConfig(context);
  const remoteIdentity = await mediaProviderIdentity(
    context.env,
    input.provider,
    config,
  );
  if (!remoteIdentity) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
  if (
    input.expectedRemoteIdentity !== undefined &&
    input.expectedRemoteIdentity !== remoteIdentity
  )
    return err({ reason: "MEDIA_PROVIDER_CHANGED" });
  if (
    input.media?.providerIdentity &&
    input.media.providerIdentity !== remoteIdentity
  )
    return err({ reason: "MEDIA_PROVIDER_CHANGED" });
  if (
    ["telegram", "discord"].includes(input.provider) &&
    !(await uniqueRegisteredMessage(context.db, input.provider, input.key))
  )
    return err({ reason: "MEDIA_REMOTE_IDENTITY_UNPROVEN" });
  const existing = await References.getMediaDeletion(
    context.db,
    input.provider,
    input.key,
  );
  const version = existing
    ? existing.version
    : input.operation === "move"
      ? input.version
      : (input.version ??
        (await captureMediaRemoteVersion(
          context,
          input.provider,
          input.key,
          config,
        )));
  // Keep the reservation even when version probing failed: retries never forget its identity.
  const result = await References.reserveMediaDeletion(context.db, {
    ...input,
    version: version ?? undefined,
    remoteIdentity,
    mediaId: input.media?.id,
    ownOrigins: mediaOwnOrigins(context.env),
    sourceGuard: mediaSourceGuard(input.media, input.key),
  });
  return result.reservation
    ? ok(result.reservation)
    : err({ reason: result.reason ?? "MEDIA_CHANGED" });
}

/** Retry is scoped to the durable object/version, never to whatever now occupies its path. */
export async function executeMediaCleanup(
  context: Context,
  reservation: MediaDeletionLedger,
): Promise<Result<{ success: true }, { reason: string }>> {
  if (reservation.state === "done") return ok({ success: true });
  const fail = async (reason: string) => {
    await References.recordMediaDeletionAttempt(
      context.db,
      reservation,
      "blocked",
      reason,
    );
    return err({ reason });
  };
  try {
    const config =
      reservation.provider === "r2"
        ? undefined
        : await ConfigService.getSystemConfig(context);
    if (
      (await mediaProviderIdentity(
        context.env,
        reservation.provider,
        config,
      )) !== reservation.remoteIdentity
    )
      return fail("MEDIA_PROVIDER_CHANGED");
    if (!reservation.version) return fail("MEDIA_REMOTE_VERSION_UNPROVEN");
    const current = await context.db
      .select()
      .from(MediaTable)
      .where(eq(MediaTable.key, reservation.objectKey))
      .get();
    if (reservation.operation === "move") {
      if (current) return fail("MEDIA_CHANGED");
      if (reservation.mediaId !== null) {
        const target = await context.db
          .select()
          .from(MediaTable)
          .where(eq(MediaTable.id, reservation.mediaId))
          .get();
        if (
          !target ||
          target.key !== reservation.targetKey ||
          target.url !== reservation.targetUrl ||
          (target.provider === "r2-native" ? "r2" : target.provider) !==
            reservation.provider
        )
          return fail("MEDIA_CHANGED");
      }
    } else if (
      current &&
      (current.id !== reservation.mediaId ||
        current.url !== reservation.url ||
        (current.provider === "r2-native" ? "r2" : current.provider) !==
          reservation.provider)
    )
      return fail("MEDIA_CHANGED");
    const ih = config?.imageHosting;
    let removed = reservation.version === ABSENT;
    if (removed) {
      const versionNow = await captureMediaRemoteVersion(
        context,
        reservation.provider,
        reservation.objectKey,
        config,
      );
      if (versionNow !== ABSENT) return fail("MEDIA_REMOTE_CHANGED");
    } else if (reservation.provider === "r2") {
      const object = await context.env.R2.head(reservation.objectKey);
      if (object && object.version !== reservation.version)
        return fail("MEDIA_REMOTE_CHANGED");
      // Workers R2 has no conditional DELETE. The version check limits retries, not external races.
      if (object) await context.env.R2.delete(reservation.objectKey);
      removed = true;
    } else if (reservation.provider === "s3") {
      const cfg = resolveValidatedS3Config(ih?.s3);
      removed =
        !!cfg &&
        !(await deleteS3Object(cfg, reservation.objectKey, reservation.version))
          .error;
    } else if (reservation.provider === "huggingface" && ih?.huggingface) {
      removed = !(
        await HuggingFace.deleteHuggingFaceFiles(
          ih.huggingface,
          [reservation.objectKey],
          reservation.version,
        )
      ).error;
    } else if (reservation.provider === "webdav" && ih?.webdav) {
      const result = await WebDav.deleteWebDavPaths(
        ih.webdav,
        [reservation.objectKey],
        reservation.version,
      );
      removed =
        !result.error &&
        result.data.deleted === 1 &&
        result.data.failed.length === 0;
    } else if (
      reservation.provider === "telegram" &&
      ih?.telegram &&
      reservation.messageId
    ) {
      if (
        !current ||
        !(await uniqueRegisteredMessage(context.db, "telegram", current.key))
      )
        return fail("MEDIA_REMOTE_IDENTITY_UNPROVEN");
      removed = !(
        await Telegram.deleteTelegramMessage(ih.telegram, reservation.messageId)
      ).error;
    } else if (
      reservation.provider === "discord" &&
      ih?.discord &&
      reservation.messageId
    ) {
      if (
        !current ||
        !(await uniqueRegisteredMessage(context.db, "discord", current.key))
      )
        return fail("MEDIA_REMOTE_IDENTITY_UNPROVEN");
      removed = !(
        await Discord.deleteDiscordMessage(ih.discord, reservation.messageId)
      ).error;
    }
    if (!removed) return fail("MEDIA_REMOTE_DELETE_FAILED");
    if (reservation.operation === "delete" && reservation.mediaId !== null)
      await context.db
        .delete(MediaTable)
        .where(
          and(
            eq(MediaTable.id, reservation.mediaId),
            eq(MediaTable.key, reservation.objectKey),
            eq(MediaTable.url, reservation.url),
          ),
        );
    await References.recordMediaDeletionAttempt(
      context.db,
      reservation,
      "done",
      null,
    );
    return ok({ success: true });
  } catch {
    return fail("MEDIA_REMOTE_DELETE_FAILED");
  }
}

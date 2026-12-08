import * as ConfigService from "@/features/config/service/config.service";
import * as DiscordChannelApi from "@/features/image-hosting/channels/discord";
import * as HuggingFaceChannelApi from "@/features/image-hosting/channels/huggingface";
import * as TelegramChannelApi from "@/features/image-hosting/channels/telegram";
import * as WebDavChannelApi from "@/features/image-hosting/channels/webdav";
import type {
  HuggingFaceChannel,
  TelegramChannel,
  WebDAVChannel,
} from "@/features/image-hosting/image-hosting.schema";
import { uploadToConfiguredApiKeyProvider } from "@/features/image-hosting/image-hosting.service";
import { enforceImageModeration } from "@/features/image-hosting/moderation/moderation.service";
import {
  copyS3Object,
  listAllS3Keys,
  listS3Objects,
  resolveValidatedS3Config,
  type S3Config,
  uploadToS3,
  uploadToS3ForMediaLibrary,
} from "@/features/image-hosting/s3/s3-upload";
import {
  formatLimitMb,
  resolveDiscordMaxBytes,
  resolveFfskyMaxBytes,
  resolveHuggingFaceMaxBytes,
  resolveImgbbMaxBytes,
  resolveR2NativeMaxBytes,
  resolveS3MaxBytes,
  resolveTelegramMaxBytes,
  resolveWebDavMaxBytes,
} from "@/features/image-hosting/size-limits";
import { isPrivateTaskStorageKey } from "@/features/import-export/private-storage";
import * as MediaRepo from "@/features/media/data/media.data";
import * as Storage from "@/features/media/data/media.storage";
import * as MediaReferences from "@/features/media/data/media-references.data";
import type {
  CreateMediaFolderInput,
  DeleteExternalFilesInput,
  DeleteMediaFoldersInput,
  GetMediaDirectoryInput,
  GetMediaListInput,
  ListExternalDirectoryInput,
  MediaProvider,
  MoveMediaFileInput,
  RenameMediaFolderInput,
  UpdateMediaNameInput,
  UploadToProviderInput,
} from "@/features/media/media.schema";
import {
  buildMediaAccessUrl,
  getLinkAccessSettings,
} from "@/features/media/service/link-access.service";
import { getImageDimensions } from "@/features/media/utils/image-dimensions";
import {
  matchesIfRange,
  parseByteRange,
  resolveByteRange,
} from "@/features/media/utils/byte-range";
import {
  buildTransformOptions,
  getBasename,
  getContentTypeFromKey,
  getParentFolder,
  joinFolderKey,
  normalizeFolderPath,
} from "@/features/media/utils/media.utils";
import * as PostMediaRepo from "@/features/posts/data/post-media.data";
import { canReadPost } from "@/features/posts/services/post-access.service";
import { getDb } from "@/lib/db";
import { err, ok, type Result } from "@/lib/errors";
import { m } from "@/paraglide/messages";
import {
  cleanupRejectedUpload,
  executeMediaCleanup,
  mediaProviderIdentity,
  reserveMediaCleanup,
} from "./media-cleanup.service";
import {
  captureMediaUploadProvenance,
  registeredMediaIdentityError,
} from "./media-provider.service";
import {
  applyMediaNoStoreHeaders,
  filterReadableMediaItems,
  getCurrentMediaAccessPosts,
  mediaOwnOrigins,
  mediaViewer,
} from "./post-media-access.service";

const DEFAULT_DIRECTORY_LIMIT = 50;

function getAllMediaReferenceKeys(
  context: DbContext,
  keys: readonly string[],
  provider = "r2",
  aliases: readonly MediaRepo.Media[] = [],
) {
  return MediaReferences.getMediaReferenceKeys(
    context.db,
    keys,
    provider,
    mediaOwnOrigins(context.env),
    aliases,
  );
}

function normalizeNativeProvider(provider: string): string {
  return provider === "r2-native" ? "r2" : provider;
}

/**
 * 将 Hono 上下文适配为服务层依赖（db + env + executionCtx），
 * 供 /media/file 等直接挂载的 Hono 路由复用服务层函数。
 */
export function resolveMediaRequestContext(c: {
  env: Env;
  executionCtx: ExecutionContext;
}): DbContext & { executionCtx: ExecutionContext } {
  return {
    db: getDb(c.env),
    env: c.env,
    executionCtx: c.executionCtx,
  };
}

export async function upload(
  context: DbContext & { executionCtx: ExecutionContext },
  input: { file: File; folder?: string; origin?: string },
) {
  const { file } = input;
  const folder = normalizeFolderPath(input.folder ?? "");

  const dimensions = getImageDimensions(await file.arrayBuffer());
  const width = dimensions?.width;
  const height = dimensions?.height;

  const uploadConfig = await ConfigService.getSystemConfig(context);
  const provenance = await captureMediaUploadProvenance(
    context.env,
    "r2",
    uploadConfig,
  );
  const uploaded = await Storage.putToR2(context.env, file, folder);

  // 上传审查：判定为成人内容时拒绝并尽力清理远端对象
  const moderation = await enforceImageModeration(context, {
    url: uploaded.url,
    file,
    origin: input.origin,
    providerLabel: "r2",
    key: uploaded.key,
    provenance,
    remoteVersion: uploaded.remoteVersion,
  });
  if (moderation.error) {
    return err({
      reason: "MEDIA_RECORD_CREATE_FAILED",
      message: moderation.error.message,
    });
  }

  try {
    const mediaRecord = await MediaRepo.insertMedia(context.db, {
      provider: "r2",
      providerIdentity: provenance.providerIdentity,
      key: uploaded.key,
      url: uploaded.url,
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType,
      sizeInBytes: uploaded.sizeInBytes,
      width,
      height,
    });
    return ok(mediaRecord);
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "media db insert failed; uploaded bytes retained",
        key: uploaded.key,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    try {
      await cleanupRejectedUpload(context, {
        provenance,
        key: uploaded.key,
        url: uploaded.url,
        remoteVersion: uploaded.remoteVersion,
      });
    } catch {
      console.error(
        JSON.stringify({
          message: "upload cleanup receipt failed",
          provider: "r2",
        }),
      );
    }
    return err({ reason: "MEDIA_RECORD_CREATE_FAILED" });
  }
}

/**
 * 解析媒体库外部渠道的上传大小上限（字节）。null = 无固定上限。
 */
function providerLimitBytes(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
  provider: string,
): number | null {
  const ih = config?.imageHosting;
  switch (provider) {
    case "s3":
      return resolveS3MaxBytes(ih?.s3);
    case "telegram":
      return resolveTelegramMaxBytes(ih?.telegram);
    case "discord":
      return resolveDiscordMaxBytes(ih?.discord);
    case "huggingface":
      return resolveHuggingFaceMaxBytes(ih?.huggingface);
    case "webdav":
      return resolveWebDavMaxBytes(ih?.webdav);
    default:
      return null;
  }
}

function fileSizeTooLargeError(limitBytes: number): {
  reason: "FILE_TOO_LARGE";
  message: string;
} {
  return {
    reason: "FILE_TOO_LARGE",
    message: m.media_upload_file_too_large_channel({
      limit: formatLimitMb(limitBytes),
    }),
  };
}

export async function uploadToProvider(
  context: DbContext & { executionCtx: ExecutionContext },
  data: UploadToProviderInput,
  file: File,
  options?: { origin?: string },
) {
  const folder = normalizeFolderPath(data.folder ?? "");
  const provider = data.providerId;
  const config = structuredClone(await ConfigService.getSystemConfig(context));
  const provenance = await captureMediaUploadProvenance(
    context.env,
    provider,
    config,
  );

  let uploadResult: Result<
    {
      key?: string;
      url: string;
      fileName?: string;
      mimeType?: string;
      sizeInBytes?: number;
      remoteVersion?: string;
    },
    { reason: string; message?: string }
  >;

  if (provider === "s3") {
    const s3Config = resolveS3ConfigForMedia(config);
    if (!s3Config) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    const limit = providerLimitBytes(config, provider);
    if (limit !== null && file.size > limit) {
      return err(fileSizeTooLargeError(limit));
    }
    const result = await uploadToS3ForMediaLibrary(s3Config, file, folder);
    if (result.error) return err({ reason: "S3_UPLOAD_FAILED" });
    uploadResult = ok(result.data);
  } else if (provider === "telegram") {
    const tgConfig = resolveTelegramConfig(config);
    if (!tgConfig) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    const limit = providerLimitBytes(config, provider);
    if (limit !== null && file.size > limit) {
      return err(fileSizeTooLargeError(limit));
    }
    const result = await TelegramChannelApi.uploadToTelegramChannel(
      tgConfig,
      file,
    );
    if (result.error) return err({ reason: "TELEGRAM_UPLOAD_FAILED" });
    // 键携带双重句柄：messageId 用于远程删除，fileId 用于代理回源。
    uploadResult = ok({
      ...result.data,
      key: `telegram/${result.data.messageId}:${result.data.fileId}`,
    });
  } else if (provider === "discord") {
    const dcConfig = resolveDiscordConfig(config);
    if (!dcConfig) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    const limit = providerLimitBytes(config, provider);
    if (limit !== null && file.size > limit) {
      return err(fileSizeTooLargeError(limit));
    }
    const result = await DiscordChannelApi.uploadToDiscordChannel(
      dcConfig,
      file,
    );
    if (result.error) return err({ reason: "DISCORD_UPLOAD_FAILED" });
    // The Discord message id is the durable handle used for remote delete.
    uploadResult = ok({
      ...result.data,
      key: result.data.messageId,
    });
  } else if (provider === "huggingface") {
    const hfConfig = resolveHuggingFaceConfig(config);
    if (!hfConfig) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    const limit = providerLimitBytes(config, provider);
    if (limit !== null && file.size > limit) {
      return err(fileSizeTooLargeError(limit));
    }
    const result = await HuggingFaceChannelApi.uploadToHuggingFaceChannel(
      hfConfig,
      file,
      folder,
    );
    if (result.error) return err({ reason: "HUGGINGFACE_UPLOAD_FAILED" });
    uploadResult = ok(result.data);
  } else if (provider === "webdav") {
    const davConfig = resolveWebDAVConfig(config);
    if (!davConfig) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    const limit = providerLimitBytes(config, provider);
    if (limit !== null && file.size > limit) {
      return err(fileSizeTooLargeError(limit));
    }
    const result = await WebDavChannelApi.uploadToWebDavChannel(
      davConfig,
      file,
      folder,
    );
    if (result.error) return err({ reason: "WEBDAV_UPLOAD_FAILED" });
    uploadResult = ok(result.data);
  } else {
    const configured = config?.imageHosting?.apiProviders?.find(
      (item) => item.id === provider,
    );
    if (!configured?.apiKey?.trim())
      return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    // The requested instance owns the transport credentials and the resulting row.
    // Never fall through to another configured instance when this one fails.
    uploadResult = await uploadToConfiguredApiKeyProvider(configured, file);
  }

  if (uploadResult.error) return err({ reason: uploadResult.error.reason });

  const data_ = uploadResult.data;
  const key =
    data_.key ??
    `${provider}/${folder ? `${folder}/` : ""}${Date.now()}-${crypto.randomUUID()}`;
  const url = data_.url;

  // 上传审查：判定为成人内容时拒绝并尽力清理远端对象
  const configForModeration = provenance.config;
  const moderation = await enforceImageModeration(context, {
    url,
    file,
    origin: options?.origin,
    providerLabel: provider,
    key,
    provenance,
    remoteVersion: data_.remoteVersion,
  });
  if (moderation.error) {
    return err({
      reason: "CONTENT_MODERATION_BLOCKED",
      message: moderation.error.message,
    });
  }

  try {
    await MediaRepo.insertMedia(context.db, {
      provider,
      providerIdentity: provenance.providerIdentity,
      key,
      url,
      fileName: data_.fileName ?? file.name,
      mimeType: data_.mimeType ?? file.type,
      sizeInBytes: data_.sizeInBytes ?? file.size,
      width: null,
      height: null,
    });
  } catch (e) {
    // D1 记录写入失败：尽力清理远端对象，并向调用方返回失败，
    // 避免「返回成功但媒体库无记录 / 无法受访问控制保护」的不一致状态。
    try {
      await cleanupRejectedUpload(context, {
        provenance,
        key,
        url,
        remoteVersion: data_.remoteVersion,
      });
    } catch {
      console.error(
        JSON.stringify({ message: "upload cleanup receipt failed", provider }),
      );
    }
    console.error(
      JSON.stringify({
        message: "media db insert failed after provider upload",
        provider,
        key,
        error: e instanceof Error ? e.message : String(e),
      }),
    );
    return err({ reason: "MEDIA_RECORD_CREATE_FAILED" });
  }

  // 对外返回按访问模式计算后的图链（Telegram/Discord 恒为代理地址）
  const accessUrl = buildMediaAccessUrl(
    getLinkAccessSettings(configForModeration),
    provider,
    key,
    url,
  );
  return ok({ url: accessUrl });
}

export async function deleteImage(
  context: DbContext & { executionCtx: ExecutionContext },
  key: string,
) {
  const record = await MediaRepo.getMediaByKey(context.db, key);
  if (record && normalizeNativeProvider(record.provider) !== "r2")
    return err({ reason: "UNSUPPORTED_PROVIDER" });
  try {
    const reserved = await reserveMediaCleanup(context, {
      provider: "r2",
      key,
      url: record?.url ?? "/images/" + key,
      media: record,
    });
    return reserved.error
      ? reserved
      : executeMediaCleanup(context, reserved.data);
  } catch {
    return err({ reason: "MEDIA_DELETE_FAILED" });
  }
}

export async function getMediaList(
  context: DbContext,
  data: GetMediaListInput,
) {
  const result = await MediaRepo.getMediaList(context.db, {
    ...data,
    ownOrigins: mediaOwnOrigins(context.env),
  });
  return {
    ...result,
    items: await filterReadableMediaItems(context, result.items),
  };
}

export async function isMediaInUse(context: DbContext, key: string) {
  const record = await MediaRepo.getMediaByKey(context.db, key);
  return (
    (await getAllMediaReferenceKeys(context, [key], record?.provider ?? "r2"))
      .length > 0
  );
}

export async function getLinkedPosts(context: DbContext, key: string) {
  const rows = await PostMediaRepo.getPostsByMediaKey(context.db, key);
  const viewer = mediaViewer(context);
  const current = new Map(
    (await getCurrentMediaAccessPosts(context.db)).map((post) => [
      post.id,
      post,
    ]),
  );
  const result = [];
  for (const row of rows) {
    const post = current.get(row.id);
    if (!post) continue;
    const owner =
      viewer.isSuperAdmin ||
      (viewer.userId !== null && viewer.userId === post.authorId);
    if (
      owner ||
      (post.status === "published" &&
        post.publishedAt !== null &&
        post.publishedAt <= new Date() &&
        (await canReadPost(context.env, post, viewer)))
    )
      result.push(row);
  }
  return result;
}

export async function getLinkedMediaKeys(
  context: DbContext,
  keys: Array<string>,
) {
  return await getAllMediaReferenceKeys(context, keys);
}

export async function getTotalMediaSize(context: DbContext) {
  return await MediaRepo.getTotalMediaSize(context.db);
}

type MediaPathChangeResult = Result<
  { success: boolean; cleanupError?: string },
  { reason: string }
>;

type MediaPathStorage = {
  copy: (
    source: string,
    target: string,
    parentVersion?: string,
  ) => Promise<Result<{ version?: string }, { reason: string }>>;
  remoteIdentity: string | null;
  url: (key: string) => string;
};

async function resolveMediaPathStorage(
  context: DbContext & { executionCtx: ExecutionContext },
  provider: string,
): Promise<Result<MediaPathStorage, { reason: string }>> {
  if (provider === "r2")
    return ok({
      copy: async (source, target) => {
        const result = await Storage.copyObjectWithVersion(
          context.env,
          source,
          target,
        );
        return result.success
          ? ok({ version: result.version })
          : err({ reason: "MEDIA_COPY_FAILED" });
      },
      remoteIdentity: await mediaProviderIdentity(context.env, provider),
      url: (key) => "/images/" + key,
    });
  const config = await ConfigService.getSystemConfig(context);
  if (provider === "s3") {
    const cfg = resolveS3ConfigForMedia(config);
    if (!cfg) return err({ reason: "S3_NOT_CONFIGURED" });
    return ok({
      copy: async (source, target) => {
        const result = await copyS3Object(cfg, source, target);
        return result.error
          ? err({ reason: result.error.reason })
          : result.data.success
            ? ok({ version: result.data.sourceEtag })
            : err({ reason: "S3_COPY_FAILED" });
      },
      remoteIdentity: await mediaProviderIdentity(
        context.env,
        provider,
        config,
      ),
      url: (key) => buildS3PublicUrl(cfg, key),
    });
  }
  if (provider === "huggingface") {
    const cfg = resolveHuggingFaceConfig(config);
    if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    return ok({
      copy: async (source, target, parentVersion) => {
        const result = parentVersion
          ? await HuggingFaceChannelApi.copyHuggingFaceFile(
              cfg,
              source,
              target,
              parentVersion,
            )
          : await HuggingFaceChannelApi.copyHuggingFaceFile(
              cfg,
              source,
              target,
            );
        return result.error
          ? err({ reason: result.error.reason })
          : result.data.success
            ? ok({ version: result.data.commitOid })
            : err({ reason: "HUGGINGFACE_COPY_FAILED" });
      },
      remoteIdentity: await mediaProviderIdentity(
        context.env,
        provider,
        config,
      ),
      url: (key) =>
        HuggingFaceChannelApi.buildHfResolveUrl(cfg.repo!.trim(), key),
    });
  }
  if (provider === "webdav") {
    const cfg = resolveWebDAVConfig(config);
    if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
    return ok({
      copy: async (source, target) => {
        const result = await WebDavChannelApi.copyWebDavObject(
          cfg,
          source,
          target,
        );
        return result.error
          ? err({ reason: result.error.reason })
          : result.data.success
            ? ok({ version: result.data.sourceEtag })
            : err({ reason: "WEBDAV_COPY_FAILED" });
      },
      remoteIdentity: await mediaProviderIdentity(
        context.env,
        provider,
        config,
      ),
      url: (key) => WebDavChannelApi.buildWebDavPublicUrl(cfg, key),
    });
  }
  return err({ reason: "UNSUPPORTED_PROVIDER" });
}

/**
 * This is a recoverable copy/commit/cleanup sequence, not a storage/D1 transaction.
 * A failed/uncertain commit leaves both byte copies intact. Never blindly delete
 * the destination as compensation: another writer may now own that path.
 */
async function changeMediaPath(
  context: DbContext & { executionCtx: ExecutionContext },
  provider: string,
  sourceKey: string,
  targetKey: string,
  fileName?: string,
  allowUntracked = false,
  storage?: MediaPathStorage,
): Promise<MediaPathChangeResult> {
  try {
    const media = await MediaRepo.getMediaByKey(context.db, sourceKey);
    if (
      (!media && !allowUntracked) ||
      (media &&
        normalizeNativeProvider(media.provider) !==
          normalizeNativeProvider(provider))
    )
      return err({ reason: "MEDIA_NOT_FOUND" });
    if (sourceKey === targetKey) return ok({ success: true });
    if ((await getAllMediaReferenceKeys(context, [sourceKey], provider)).length)
      return err({ reason: "MEDIA_IN_USE" });
    // The key is globally unique in D1, including records for other providers.
    if (await MediaRepo.getMediaByKey(context.db, targetKey))
      return err({ reason: "MEDIA_TARGET_EXISTS" });
    if (!storage) {
      const resolved = await resolveMediaPathStorage(context, provider);
      if (resolved.error) return resolved;
      storage = resolved.data;
    }
    if (media) {
      const identityError = registeredMediaIdentityError(
        provider,
        media.providerIdentity,
        storage.remoteIdentity,
      );
      if (identityError) return err({ reason: identityError });
    }
    const copied = await storage.copy(sourceKey, targetKey);
    if (copied.error) return copied;
    // A post may have been saved while the upstream copy was in flight.
    if ((await getAllMediaReferenceKeys(context, [sourceKey], provider)).length)
      return err({ reason: "MEDIA_IN_USE" });
    const reserved = await reserveMediaCleanup(context, {
      provider,
      key: sourceKey,
      url: media?.url ?? storage.url(sourceKey),
      media,
      operation: "move",
      targetKey,
      targetUrl: storage.url(targetKey),
      version: copied.data.version,
      expectedRemoteIdentity: storage.remoteIdentity,
    });
    if (reserved.error) return reserved;
    if (media) {
      const committed = await MediaRepo.updateMediaPathIfUnchanged(
        context.db,
        media,
        {
          key: targetKey,
          fileName: fileName ?? media.fileName,
          url: storage.url(targetKey),
        },
      );
      if (!committed) return err({ reason: "MEDIA_CHANGED" });
    } else if (
      (await MediaRepo.getMediaByKey(context.db, sourceKey)) ||
      (await MediaRepo.getMediaByKey(context.db, targetKey))
    ) {
      return err({ reason: "MEDIA_CHANGED" });
    }
    const cleanup = await executeMediaCleanup(context, reserved.data);
    if (cleanup.error)
      return ok({ success: true, cleanupError: cleanup.error.reason });
    return ok({ success: true });
  } catch (error) {
    console.error(
      "Media path change failed; source retained",
      sourceKey,
      targetKey,
      error,
    );
    return err({ reason: "MEDIA_MOVE_FAILED" });
  }
}

export async function updateMediaName(
  context: DbContext & { executionCtx: ExecutionContext },
  data: UpdateMediaNameInput,
): Promise<MediaPathChangeResult> {
  const provider = normalizeNativeProvider(data.providerId ?? "r2");
  if (provider === "r2") {
    // R2 only changes the display label; linked image URLs remain unchanged.
    const media = await MediaRepo.getMediaByKey(context.db, data.key);
    if (!media || normalizeNativeProvider(media.provider) !== "r2")
      return err({ reason: "MEDIA_NOT_FOUND" });
    const committed = await MediaRepo.updateMediaPathIfUnchanged(
      context.db,
      media,
      {
        key: media.key,
        fileName: data.name,
        url: media.url,
      },
    );
    return committed ? ok({ success: true }) : err({ reason: "MEDIA_CHANGED" });
  }
  if (!["s3", "huggingface", "webdav"].includes(provider))
    return err({ reason: "UNSUPPORTED_PROVIDER" });
  if (
    data.name.includes("/") ||
    data.name.includes("\\") ||
    data.name === "." ||
    data.name === ".."
  )
    return err({ reason: "MEDIA_INVALID_FILE_NAME" });
  const dir = data.key.slice(0, data.key.lastIndexOf("/") + 1);
  return changeMediaPath(
    context,
    provider,
    data.key,
    dir + data.name,
    data.name,
  );
}

export async function moveMediaFile(
  context: DbContext & { executionCtx: ExecutionContext },
  data: MoveMediaFileInput,
): Promise<MediaPathChangeResult> {
  const provider = normalizeNativeProvider(data.providerId ?? "r2");
  if (!["r2", "s3", "huggingface", "webdav"].includes(provider))
    return err({ reason: "UNSUPPORTED_PROVIDER" });
  const name = getBasename(data.key);
  const folder = normalizeFolderPath(data.targetFolder ?? "");
  return changeMediaPath(
    context,
    provider,
    data.key,
    folder ? folder + "/" + name : name,
  );
}

export interface MoveMediaFilesOutcome {
  moved: number;
  skipped: number;
  movedKeys: string[];
  failedKeys: string[];
  skippedKeys: string[];
  error?: string;
}

/** Process every unique selection; failures never erase earlier committed keys. */
export async function moveMediaFiles(
  context: DbContext & { executionCtx: ExecutionContext },
  data: { keys: string[]; targetFolder: string; providerId?: string },
): Promise<MoveMediaFilesOutcome> {
  const movedKeys: string[] = [];
  const failedKeys: string[] = [];
  const skippedKeys: string[] = [];
  let error: string | undefined;
  const targetFolder = normalizeFolderPath(data.targetFolder);
  for (const key of new Set(data.keys)) {
    if (
      key.endsWith("/") ||
      normalizeFolderPath(getParentFolder(key)) === targetFolder
    ) {
      skippedKeys.push(key);
      continue;
    }
    try {
      const result = await moveMediaFile(context, {
        key,
        targetFolder,
        providerId: data.providerId,
      });
      if (result.error) {
        failedKeys.push(key);
        error ??= result.error.reason;
      } else {
        movedKeys.push(key);
        error ??= result.data.cleanupError;
      }
    } catch {
      failedKeys.push(key);
      error ??= "MEDIA_MOVE_FAILED";
    }
  }
  return {
    moved: movedKeys.length,
    skipped: skippedKeys.length,
    movedKeys,
    failedKeys,
    skippedKeys,
    ...(error ? { error } : {}),
  };
}

async function enrichDirectoryFiles(
  context: DbContext,
  keys: string[],
): Promise<MediaDirectoryFile[]> {
  const mediaByKey = new Map(
    (await MediaRepo.getMediaByKeys(context.db, keys)).map((m) => [m.key, m]),
  );
  const linkedKeys = new Set(await getAllMediaReferenceKeys(context, keys));

  const files = keys.map((key) => {
    const rec = mediaByKey.get(key);
    return {
      key,
      name: rec?.fileName ?? getBasename(key),
      url: rec?.url ?? `/images/${key}`,
      mimeType:
        rec?.mimeType ??
        getContentTypeFromKey(key) ??
        "application/octet-stream",
      sizeInBytes: rec?.sizeInBytes ?? 0,
      width: rec?.width ?? null,
      height: rec?.height ?? null,
      createdAt: rec?.createdAt ?? null,
      isLinked: linkedKeys.has(key),
    };
  });
  return filterReadableMediaItems(context, files);
}

export async function getMediaDirectory(
  context: DbContext,
  data: GetMediaDirectoryInput,
) {
  const folder = normalizeFolderPath(data.folder ?? "");
  const search = data.search?.trim() ?? "";
  const unusedOnly = data.unusedOnly ?? false;
  const prefix = folder ? `${folder}/` : "";

  // Search: unless a folder is being viewed, flatten the whole bucket and
  // filter by basename. When a folder is given the search stays scoped to
  // that folder's prefix so opening a folder never silently shows global
  // results.
  if (search) {
    const allKeys = await Storage.listAllKeys(context.env, prefix);
    const fileKeys = allKeys.filter((k) => !k.endsWith("/"));
    let files = await enrichDirectoryFiles(context, fileKeys);

    const query = search.toLowerCase();
    files = files.filter((f) => f.name.toLowerCase().includes(query));
    if (unusedOnly) files = files.filter((f) => !f.isLinked);

    return {
      folder,
      folders: [],
      files,
      nextCursor: null,
      hasMore: false,
    };
  }

  const result = await Storage.listR2Directory(context.env, {
    prefix,
    cursor: data.cursor,
    limit: data.limit ?? DEFAULT_DIRECTORY_LIMIT,
  });

  const fileKeys = result.objects
    .map((o) => o.key)
    .filter((k) => !k.endsWith("/"));
  const folders = result.delimitedPrefixes
    .filter((p) => p.endsWith("/") && !p.includes("//"))
    .map((key) => ({ key, name: getBasename(key) }));

  let files = await enrichDirectoryFiles(context, fileKeys);
  if (unusedOnly) files = files.filter((f) => !f.isLinked);

  return {
    folder,
    folders,
    files,
    nextCursor: result.truncated ? result.cursor : null,
    hasMore: result.truncated,
  };
}

export async function createFolder(
  context: DbContext,
  data: CreateMediaFolderInput,
) {
  const name = data.name.replace(/^\/+|\/+$/g, "").trim();
  if (!name || name.includes("/")) {
    return err({ reason: "MEDIA_INVALID_FOLDER_NAME" });
  }
  const parent = normalizeFolderPath(data.parent);
  const key = joinFolderKey(parent, name);
  await Storage.createFolderMarker(context.env, key);
  return ok({ key, name });
}

export async function renameFolder(
  context: DbContext & { executionCtx: ExecutionContext },
  data: RenameMediaFolderInput,
) {
  const folderKey = Storage.normalizeFolderKey(data.key);
  const name = data.name.replace(/^\/+|\/+$/g, "").trim();
  if (!folderKey || !name || name.includes("/"))
    return err({ reason: "MEDIA_INVALID_FOLDER_NAME" });
  const newKey = joinFolderKey(getParentFolder(folderKey), name);
  if (newKey === folderKey) return ok({ key: folderKey });
  const provider = normalizeNativeProvider(data.providerId ?? "r2");
  if (!["r2", "s3", "huggingface", "webdav"].includes(provider))
    return err({ reason: "UNSUPPORTED_PROVIDER" });
  try {
    const resolved = await resolveMediaPathStorage(context, provider);
    if (resolved.error) return resolved;
    const storage = resolved.data;
    const records = await MediaRepo.getMediaByKeyPrefix(
      context.db,
      folderKey,
      provider,
    );
    for (const media of records) {
      const identityError = registeredMediaIdentityError(
        provider,
        media.providerIdentity,
        storage.remoteIdentity,
      );
      if (identityError) return err({ reason: identityError });
    }
    let keys: string[];
    if (provider === "r2")
      keys = await Storage.listAllKeys(context.env, folderKey);
    else {
      const config = await ConfigService.getSystemConfig(context);
      if (provider === "s3") {
        const cfg = resolveS3ConfigForMedia(config);
        if (!cfg) return err({ reason: "S3_NOT_CONFIGURED" });
        const listed = await listAllS3Keys(cfg, folderKey);
        if (listed.error) return listed;
        keys = listed.data;
      } else if (provider === "huggingface") {
        const cfg = resolveHuggingFaceConfig(config);
        if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
        const listed = await HuggingFaceChannelApi.listAllHuggingFacePaths(
          cfg,
          normalizeFolderPath(folderKey),
        );
        if (listed.error) return listed;
        keys = listed.data;
      } else {
        const cfg = resolveWebDAVConfig(config);
        if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
        const listed = await WebDavChannelApi.listAllWebDavFilePaths(
          cfg,
          normalizeFolderPath(folderKey),
        );
        if (listed.error) return listed;
        keys = listed.data;
      }
    }
    keys = [...new Set([...keys, ...records.map((record) => record.key)])];
    if (keys.some((key) => !key.startsWith(folderKey)))
      return err({ reason: "MEDIA_INVALID_FOLDER_NAME" });
    if ((await getAllMediaReferenceKeys(context, keys, provider)).length)
      return err({ reason: "MEDIA_IN_USE" });
    const targetFor = (key: string) => newKey + key.slice(folderKey.length);
    for (const key of keys) {
      if (await MediaRepo.getMediaByKey(context.db, targetFor(key)))
        return err({ reason: "MEDIA_TARGET_EXISTS" });
    }
    if (provider === "webdav" && keys.length === 0) {
      const cfg = resolveWebDAVConfig(
        await ConfigService.getSystemConfig(context),
      );
      if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
      const created = await WebDavChannelApi.ensureWebDavFolder(
        cfg,
        normalizeFolderPath(newKey),
      );
      if (created.error) return created;
    }
    const copies: Array<{ key: string; version?: string }> = [];
    // Copy every object before committing any metadata or deleting any source.
    for (const key of keys) {
      const copied = await storage.copy(
        key,
        targetFor(key),
        provider === "huggingface" ? copies.at(-1)?.version : undefined,
      );
      if (copied.error) return copied;
      copies.push({ key, version: copied.data.version });
    }
    if ((await getAllMediaReferenceKeys(context, keys, provider)).length)
      return err({ reason: "MEDIA_IN_USE" });
    const tracked = new Set(records.map((record) => record.key));
    for (const key of keys.filter((key) => !tracked.has(key))) {
      if (
        (await MediaRepo.getMediaByKey(context.db, key)) ||
        (await MediaRepo.getMediaByKey(context.db, targetFor(key)))
      )
        return err({ reason: "MEDIA_CHANGED" });
    }
    const reservations = [];
    for (const copy of copies) {
      const media = records.find((row) => row.key === copy.key);
      const reserved = await reserveMediaCleanup(context, {
        provider,
        key: copy.key,
        url: media?.url ?? storage.url(copy.key),
        media,
        operation: "move",
        targetKey: targetFor(copy.key),
        targetUrl: storage.url(targetFor(copy.key)),
        expectedRemoteIdentity: storage.remoteIdentity,
        version:
          provider === "huggingface" ? copies.at(-1)?.version : copy.version,
      });
      if (reserved.error) return reserved;
      reservations.push(reserved.data);
    }
    if (
      !(await MediaRepo.updateMediaPathsIfUnchanged(
        context.db,
        records.map((source) => ({
          source,
          target: {
            key: targetFor(source.key),
            url: storage.url(targetFor(source.key)),
          },
        })),
      ))
    )
      return err({ reason: "MEDIA_CHANGED" });
    let cleanupError: string | undefined;
    if (provider === "huggingface" && reservations.length > 1) {
      const cleanupConfig = await ConfigService.getSystemConfig(context);
      const cfg = resolveHuggingFaceConfig(cleanupConfig);
      const version = reservations[0].version;
      const scope = await mediaProviderIdentity(
        context.env,
        provider,
        cleanupConfig,
      );
      let removed = false;
      try {
        removed =
          !!cfg &&
          !!version &&
          reservations.length <= 50 &&
          reservations.every(
            (r) => r.version === version && r.remoteIdentity === scope,
          ) &&
          !(await MediaRepo.getMediaByKeys(context.db, keys)).length &&
          !(
            await HuggingFaceChannelApi.deleteHuggingFaceFiles(
              cfg,
              keys,
              version,
            )
          ).error;
      } catch {
        removed = false;
      }
      for (const reservation of reservations)
        await MediaReferences.recordMediaDeletionAttempt(
          context.db,
          reservation,
          removed ? "done" : "blocked",
          removed ? null : "MEDIA_SOURCE_DELETE_FAILED",
        );
      if (!removed) cleanupError = "MEDIA_SOURCE_DELETE_FAILED";
    } else
      for (const reservation of reservations) {
        const cleanup = await executeMediaCleanup(context, reservation);
        if (cleanup.error) cleanupError = cleanup.error.reason;
      }
    // Do not recursively DELETE a WebDAV collection: a concurrently uploaded
    // child was never part of this operation. Its empty containers may remain.
    return ok({ key: newKey, ...(cleanupError ? { cleanupError } : {}) });
  } catch (error) {
    console.error(
      "Media folder change failed; source retained",
      folderKey,
      newKey,
      error,
    );
    return err({ reason: "MEDIA_MOVE_FAILED" });
  }
}

export async function deleteFolders(
  context: DbContext & { executionCtx: ExecutionContext },
  data: DeleteMediaFoldersInput,
) {
  const provider = normalizeNativeProvider(data.providerId ?? "r2");
  if (!["r2", "s3", "huggingface", "webdav"].includes(provider))
    return err({ reason: "UNSUPPORTED_PROVIDER" });
  const config =
    provider === "r2" ? {} : await ConfigService.getSystemConfig(context);
  const expectedRemoteIdentity =
    provider === "r2"
      ? undefined
      : await mediaProviderIdentity(context.env, provider, config);
  const deletedFileKeys: string[] = [];
  const deletedFolderKeys: string[] = [];
  const failedFolderKeys = new Set<string>();
  let skippedFiles = 0;
  for (const folder of [...new Set(data.keys)]) {
    try {
      const folderKey = Storage.normalizeFolderKey(folder);
      if (!folderKey) {
        failedFolderKeys.add(folder);
        continue;
      }
      // Capture the same provider/config/prefix for both complete listings.
      let listKeys: () => Promise<Result<string[], { reason: string }>>;
      let collectionAbsent: (() => Promise<boolean>) | undefined;
      if (provider === "r2")
        listKeys = async () =>
          ok(await Storage.listAllKeys(context.env, folderKey));
      else if (provider === "s3") {
        const cfg = resolveS3ConfigForMedia(config);
        if (!cfg) return err({ reason: "S3_NOT_CONFIGURED" });
        listKeys = () => listAllS3Keys(cfg, folderKey);
      } else if (provider === "huggingface") {
        const cfg = resolveHuggingFaceConfig(config);
        if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
        listKeys = () =>
          HuggingFaceChannelApi.listAllHuggingFacePaths(
            cfg,
            normalizeFolderPath(folderKey),
          );
      } else {
        const cfg = resolveWebDAVConfig(config);
        if (!cfg) return err({ reason: "PROVIDER_NOT_CONFIGURED" });
        listKeys = () =>
          WebDavChannelApi.listAllWebDavFilePaths(
            cfg,
            normalizeFolderPath(folderKey),
          );
        collectionAbsent = async () => {
          // File enumeration does not prove a WebDAV collection is absent.
          // Never recursively DELETE it: a new child was not reserved by us.
          const response = await fetch(
            `${WebDavChannelApi.buildWebDavUrl(cfg, folderKey)}/`,
            {
              method: "HEAD",
              redirect: "error",
              headers: cfg.username
                ? {
                    Authorization: `Basic ${btoa(`${cfg.username}:${cfg.password || ""}`)}`,
                  }
                : {},
            },
          );
          return response.status === 404;
        };
      }
      const listed = await listKeys();
      if (listed.error) {
        failedFolderKeys.add(folder);
        continue;
      }
      const allKeys = listed.data;
      const fileKeys = allKeys.filter((key) => !key.endsWith("/"));
      let skipped = 0;
      if (provider === "r2") {
        for (const key of fileKeys) {
          const result = await deleteImage(context, key);
          if (result.error) {
            skipped++;
            if (result.error.reason !== "MEDIA_IN_USE")
              failedFolderKeys.add(folder);
          } else deletedFileKeys.push(key);
        }
      } else {
        const result = await deleteExternalFiles(
          context,
          { providerId: provider, keys: fileKeys },
          { expectedRemoteIdentity },
        );
        deletedFileKeys.push(...result.deletedKeys);
        skipped = result.skipped;
        if (result.failedKeys.length > 0) failedFolderKeys.add(folder);
      }
      skippedFiles += skipped;
      // A folder that still contains a protected/failed file stays selected.
      if (skipped > 0) continue;
      let markersDeleted = true;
      for (const marker of allKeys.filter((key) => key.endsWith("/"))) {
        try {
          if (provider === "r2") {
            if ((await deleteImage(context, marker)).error)
              markersDeleted = false;
          } else if (provider === "s3") {
            const result = await deleteExternalFiles(
              context,
              { providerId: provider, keys: [marker] },
              { expectedRemoteIdentity },
            );
            if (result.deleted !== 1) markersDeleted = false;
          }
        } catch {
          markersDeleted = false;
        }
      }
      if (!markersDeleted) {
        failedFolderKeys.add(folder);
        continue;
      }
      // Re-list every page, but never delete anything discovered after reservation.
      const remaining = await listKeys();
      if (
        remaining.error ||
        remaining.data.length > 0 ||
        (collectionAbsent && !(await collectionAbsent()))
      ) {
        failedFolderKeys.add(folder);
        continue;
      }
      deletedFolderKeys.push(folder);
    } catch (error) {
      failedFolderKeys.add(folder);
      console.error("Media folder delete failed", provider, folder, error);
    }
  }
  const uniqueDeletedFileKeys = [...new Set(deletedFileKeys)];
  const outcome = {
    deletedFolders: deletedFolderKeys.length,
    deletedFiles: uniqueDeletedFileKeys.length,
    skippedFiles,
    deletedFileKeys: uniqueDeletedFileKeys,
    deletedFolderKeys,
  };
  if (failedFolderKeys.size > 0)
    return err({
      reason: "MEDIA_DELETE_FAILED",
      failedFolderKeys: [...failedFolderKeys],
      ...outcome,
    });
  return ok(outcome);
}

export interface MediaDirectoryFile {
  key: string;
  name: string;
  url: string;
  mimeType: string;
  sizeInBytes: number;
  width: number | null;
  height: number | null;
  createdAt: Date | null;
  isLinked: boolean;
}

export async function handleImageRequest(
  env: Env,
  key: string,
  request: Request,
  options?: { originalOnly?: boolean },
) {
  if (isPrivateTaskStorageKey(key)) {
    const headers = new Headers();
    applyMediaNoStoreHeaders(headers);
    const body = request.method === "HEAD" ? null : "Not Found";
    return new Response(body, { status: 404, headers });
  }
  const url = new URL(request.url);
  const searchParams = url.searchParams;

  const missingOriginal = () => {
    const headers = new Headers();
    applyMediaNoStoreHeaders(headers);
    return new Response(request.method === "HEAD" ? null : "Image not found", {
      status: 404,
      headers,
    });
  };
  const originalHeaders = (source: R2Object) => {
    const headers = new Headers();
    source.writeHttpMetadata(headers);
    headers.set(
      "Content-Type",
      source.httpMetadata?.contentType ||
        getContentTypeFromKey(key) ||
        "application/octet-stream",
    );
    headers.set("ETag", source.httpEtag);
    headers.set("Last-Modified", source.uploaded.toUTCString());
    headers.set("Accept-Ranges", "bytes");
    applyMediaNoStoreHeaders(headers);
    return headers;
  };
  const serveOriginal = async () => {
    if (request.method === "HEAD") {
      const head = await env.R2.head(key);
      if (!head) return missingOriginal();
      const headers = originalHeaders(head);
      headers.set("Content-Length", String(head.size));
      return new Response(null, { status: 200, headers });
    }

    const rangeHeader = request.headers.get("range");
    const parsedRange = rangeHeader ? parseByteRange(rangeHeader) : null;
    if (parsedRange) {
      const head = await env.R2.head(key);
      if (!head) return missingOriginal();
      if (
        matchesIfRange(
          request.headers.get("if-range"),
          head.httpEtag,
          head.uploaded,
        )
      ) {
        const bounds = resolveByteRange(parsedRange, head.size);
        if (!bounds) {
          const headers = originalHeaders(head);
          headers.set("Content-Range", `bytes */${head.size}`);
          headers.set("Content-Length", "0");
          return new Response(null, { status: 416, headers });
        }
        const ranged = await env.R2.get(key, {
          range: { offset: bounds.start, length: bounds.length },
          onlyIf: { etagMatches: head.etag },
        });
        if (!ranged) return missingOriginal();
        // An overwrite between HEAD and GET must not mix old range metadata
        // with new bytes. A failed conditional read falls back to the full object.
        if ("body" in ranged) {
          const headers = originalHeaders(ranged);
          headers.set("Content-Length", String(bounds.length));
          headers.set(
            "Content-Range",
            `bytes ${bounds.start}-${bounds.end}/${head.size}`,
          );
          return new Response(ranged.body, { status: 206, headers });
        }
      }
    }

    const object = await env.R2.get(key);
    if (!object) return missingOriginal();
    const headers = originalHeaders(object);
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, { status: 200, headers });
  };

  // 1. 防止循环调用 & 显式请求原图
  const viaHeader = request.headers.get("via");
  const isLoop = viaHeader && /image-resizing/.test(viaHeader);
  const wantsOriginal = searchParams.get("original") === "true";
  const contentType = getContentTypeFromKey(key);

  if (
    options?.originalOnly ||
    request.method === "HEAD" ||
    request.headers.has("range") ||
    (contentType === undefined || !contentType.startsWith("image/")) ||
    isLoop ||
    wantsOriginal
  ) {
    return await serveOriginal();
  }

  // 2. 构建 Cloudflare Image Resizing 参数
  const transformOptions = buildTransformOptions(
    searchParams,
    request.headers.get("Accept") || "",
  );

  // 3. 尝试进行图片处理
  try {
    const origin = url.origin;
    const sourceImageUrl = `${origin}/images/${key}?original=true`;

    const subRequestHeaders = new Headers();

    const headersToKeep = ["user-agent", "accept", "referer"];
    for (const [k, v] of request.headers.entries()) {
      if (headersToKeep.includes(k.toLowerCase())) {
        subRequestHeaders.set(k, v);
      }
    }

    const imageRequest = new Request(sourceImageUrl, {
      headers: subRequestHeaders,
    });

    // 调用 Cloudflare Images 变换
    const response = await fetch(imageRequest, {
      cf: { image: transformOptions },
    });

    // 如果变换失败 (如格式不支持)，降级回原图
    if (!response.ok) {
      console.error(
        JSON.stringify({
          message: "image transform failed",
          key,
          status: response.status,
          statusText: response.statusText,
        }),
      );
      return await serveOriginal();
    }

    // 4. 返回处理后的图片
    // 使用 new Response(response.body, response) 保持状态码和其它优化头信息
    const newResponse = new Response(response.body, response);

    // 覆盖/补充必要的缓存头
    applyMediaNoStoreHeaders(newResponse.headers);

    return newResponse;
  } catch (e) {
    console.error(
      JSON.stringify({
        message: "image transform error",
        key,
        error: e instanceof Error ? e.message : String(e),
      }),
    );
    return await serveOriginal();
  }
}

// ── Media Provider Management ────────────────────────────────

function resolveS3ConfigForMedia(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
): S3Config | null {
  return resolveValidatedS3Config(config?.imageHosting?.s3);
}

function resolveTelegramConfig(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
): TelegramChannel | null {
  const ch = config?.imageHosting?.telegram;
  if (!ch?.botToken?.trim() || !ch?.chatId?.trim()) return null;
  return ch;
}

function resolveDiscordConfig(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
) {
  const ch = config?.imageHosting?.discord;
  if (!ch?.botToken?.trim() || !ch?.channelId?.trim()) return null;
  return ch;
}

function resolveHuggingFaceConfig(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
): HuggingFaceChannel | null {
  const ch = config?.imageHosting?.huggingface;
  if (!ch?.token?.trim() || !ch?.repo?.trim()) return null;
  return ch;
}

function resolveWebDAVConfig(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
): WebDAVChannel | null {
  const ch = config?.imageHosting?.webdav;
  if (!ch?.baseUrl?.trim()) return null;
  return ch;
}

export async function getMediaProviders(
  context: DbContext & { executionCtx: ExecutionContext },
): Promise<MediaProvider[]> {
  const config = await ConfigService.getSystemConfig(context);
  const ih = config?.imageHosting;
  const activeProvider = ih?.activeProvider ?? null;
  const providers: MediaProvider[] = [];

  const isActive = (id: string) =>
    activeProvider === null ? false : activeProvider === id;

  // R2 Native — always available
  providers.push({
    id: "r2",
    name: "Cloudflare R2",
    type: "r2",
    canList: true,
    canDelete: true,
    canUpload: true,
    canCreateFolder: true,
    canRename: true,
    canMove: true,
    isDefault: activeProvider === null || activeProvider === "r2-native",
    maxFileSizeBytes: resolveR2NativeMaxBytes(),
  });

  // S3
  const s3Config = resolveS3ConfigForMedia(config);
  if (s3Config) {
    providers.push({
      id: "s3",
      name: ih?.s3?.provider ? `${ih.s3.provider} (S3)` : "S3",
      type: "s3",
      canList: true,
      canDelete: true,
      canUpload: true,
      canCreateFolder: true,
      canRename: true,
      canMove: true,
      isDefault: isActive("s3"),
      maxFileSizeBytes: resolveS3MaxBytes(ih?.s3),
    });
  }

  // API Key providers
  const apiProviders = ih?.apiProviders ?? [];
  for (const p of apiProviders) {
    if (!p.apiKey?.trim()) continue;
    providers.push({
      id: p.id,
      name: p.name,
      type: "api-key",
      canList: false,
      canDelete: false,
      canUpload: true,
      canCreateFolder: false,
      isDefault: isActive("api-key"),
      maxFileSizeBytes:
        p.type === "imgbb" ? resolveImgbbMaxBytes() : resolveFfskyMaxBytes(),
    });
  }

  // Telegram — D1-index listing; real remote delete via Bot API.
  // No rename/move/folders: messages cannot be edited into other "paths".
  if (ih?.telegram?.botToken?.trim() && ih?.telegram?.chatId?.trim()) {
    providers.push({
      id: "telegram",
      name: "Telegram",
      type: "telegram",
      canList: true,
      canDelete: true,
      canUpload: true,
      canCreateFolder: false,
      canRename: false,
      canMove: false,
      isDefault: isActive("telegram"),
      maxFileSizeBytes: resolveTelegramMaxBytes(ih.telegram),
    });
  }

  // Discord — authoritative channel-history listing; real remote delete.
  if (ih?.discord?.botToken?.trim() && ih?.discord?.channelId?.trim()) {
    providers.push({
      id: "discord",
      name: "Discord",
      type: "discord",
      canList: true,
      canDelete: true,
      canUpload: true,
      canCreateFolder: false,
      canRename: false,
      canMove: false,
      isDefault: isActive("discord"),
      maxFileSizeBytes: resolveDiscordMaxBytes(ih.discord),
    });
  }

  // HuggingFace — full CRUD via the datasets commit protocol
  if (ih?.huggingface?.token?.trim() && ih?.huggingface?.repo?.trim()) {
    providers.push({
      id: "huggingface",
      name: "HuggingFace",
      type: "huggingface",
      canList: true,
      canDelete: true,
      canUpload: true,
      canCreateFolder: true,
      canRename: true,
      canMove: true,
      isDefault: isActive("huggingface"),
      maxFileSizeBytes: resolveHuggingFaceMaxBytes(ih.huggingface),
    });
  }

  // WebDAV — full CRUD via PROPFIND/MKCOL/MOVE/DELETE
  if (ih?.webdav?.baseUrl?.trim()) {
    providers.push({
      id: "webdav",
      name: "WebDAV",
      type: "webdav",
      canList: true,
      canDelete: true,
      canUpload: true,
      canCreateFolder: true,
      canRename: true,
      canMove: true,
      isDefault: isActive("webdav"),
      maxFileSizeBytes: resolveWebDavMaxBytes(ih.webdav),
    });
  }

  return providers;
}

export interface ExternalDirectoryFile {
  key: string;
  name: string;
  url: string;
  mimeType: string;
  sizeInBytes: number;
  /** Optional: only providers that expose a timestamp (S3, D1 index) fill it. */
  createdAt?: Date | null;
}

export interface ExternalDirectoryResult {
  files: ExternalDirectoryFile[];
  folders: Array<{ key: string; name: string }>;
  nextContinuationToken: string | null;
  error?: string;
}

export async function listExternalDirectory(
  context: DbContext & { executionCtx: ExecutionContext },
  data: ListExternalDirectoryInput,
): Promise<ExternalDirectoryResult> {
  const provider = data.providerId;

  // Telegram & API-Key: D1 index only. The Telegram Bot API cannot
  // enumerate chat history, so the blog's own upload index is the only
  // possible (and authoritative-for-blog) view of these channels.
  if (provider === "telegram" || provider === "api-key") {
    const result = await listExternalDirectoryFromD1(context, data);
    return {
      ...result,
      files: await filterReadableMediaItems(context, result.files, provider),
    };
  }

  // S3, Discord, HuggingFace, WebDAV: the remote channel listing is
  // authoritative and complete — anything uploaded outside the blog shows
  // up and remotely deleted files disappear. No D1 merge, otherwise records
  // whose real object is gone would linger and duplicates would appear.
  const result = await listExternalDirectoryDirect(context, data);
  return {
    ...result,
    files: await filterReadableMediaItems(context, result.files, provider),
  };
}

async function listExternalDirectoryFromD1(
  context: DbContext & { executionCtx: ExecutionContext },
  data: ListExternalDirectoryInput,
): Promise<ExternalDirectoryResult> {
  const provider = data.providerId;
  const search = data.search?.trim();

  const { items, nextCursor } = await MediaRepo.getMediaByProvider(
    context.db,
    provider,
    {
      limit: DEFAULT_DIRECTORY_LIMIT,
      search,
      cursor: data.continuationToken
        ? Number(data.continuationToken)
        : undefined,
    },
  );

  // 对外展示/复制的链接按访问模式计算（Telegram/Discord 恒为代理地址）
  const config = await ConfigService.getSystemConfig(context);
  const accessSettings = getLinkAccessSettings(config);

  const files: ExternalDirectoryFile[] = items.map((item) => ({
    key: item.key,
    name: item.fileName,
    url: buildMediaAccessUrl(accessSettings, provider, item.key, item.url),
    mimeType: item.mimeType,
    sizeInBytes: item.sizeInBytes,
    createdAt: item.createdAt,
  }));

  return {
    files,
    folders: [],
    nextContinuationToken: nextCursor ? String(nextCursor) : null,
  };
}

/** 按访问模式把渠道直链转换为对外地址（Telegram/Discord 恒代理，其余 protected 时代理） */
function withAccessUrls(
  config: Awaited<ReturnType<typeof ConfigService.getSystemConfig>>,
  provider: string,
  files: ExternalDirectoryFile[],
): ExternalDirectoryFile[] {
  const settings = getLinkAccessSettings(config);
  return files.map((f) => ({
    ...f,
    url: buildMediaAccessUrl(settings, provider, f.key, f.url),
  }));
}

async function listExternalDirectoryDirect(
  context: DbContext & { executionCtx: ExecutionContext },
  data: ListExternalDirectoryInput,
): Promise<ExternalDirectoryResult> {
  const provider = data.providerId;

  if (provider === "s3") {
    const config = await ConfigService.getSystemConfig(context);
    const s3Config = resolveS3ConfigForMedia(config);
    if (!s3Config)
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: "S3 未配置或缺少必要字段",
      };

    // Browse the REAL bucket root: the configured pathPrefix appears as a
    // regular folder, exactly like the actual S3 storage layout.
    const folder = normalizeFolderPath(data.folder ?? "");
    const result = await listS3Objects(s3Config, {
      prefix: folder ? `${folder}/` : "",
      delimiter: "/",
      continuationToken: data.continuationToken,
    });

    if (result.error) {
      console.error(
        JSON.stringify({
          message: "s3 list failed",
          error: result.error.message,
        }),
      );
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: result.error.message,
      };
    }

    // Zero-byte keys ending with "/" are folder markers — hide them from files.
    const files: ExternalDirectoryFile[] = result.data.objects
      .filter((o) => !o.key.endsWith("/"))
      .map((o) => ({
        key: o.key,
        name: getBasename(o.key),
        url: buildS3PublicUrl(s3Config, o.key),
        mimeType: guessMimeFromKey(o.key),
        sizeInBytes: o.size,
        createdAt: o.lastModified ? new Date(o.lastModified) : null,
      }));

    return {
      files: withAccessUrls(config, provider, files),
      // Trailing-slash keys keep frontend folder detection (isFolderKey)
      // consistent with the R2 provider. Malformed prefixes with `//` are
      // filtered out so clicking them can never produce `folder=…//`.
      folders: result.data.prefixes
        .filter((p) => !p.includes("//"))
        .map((p) => ({ key: `${p}/`, name: getBasename(p) })),
      nextContinuationToken: result.data.isTruncated
        ? (result.data.nextContinuationToken ?? null)
        : null,
    };
  }

  if (provider === "discord") {
    const config = await ConfigService.getSystemConfig(context);
    const discordConfig = resolveDiscordConfig(config);
    if (!discordConfig)
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: "Discord 未配置",
      };

    // Page through the real channel history; every attachment becomes an
    // entry keyed by `${messageId}:${index}` so deletion maps back to the
    // exact message that carries it.
    const page = await DiscordChannelApi.listDiscordAttachments(
      discordConfig,
      data.continuationToken || undefined,
    );

    if (page.error) {
      console.error(
        JSON.stringify({
          message: "discord list failed",
          error: page.error.message,
        }),
      );
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: page.error.message,
      };
    }

    return {
      files: withAccessUrls(
        config,
        provider,
        page.data.files.map((f) => ({
          key: f.key,
          name: f.name,
          url: f.url,
          mimeType: f.mimeType,
          sizeInBytes: f.sizeInBytes,
        })),
      ),
      folders: [],
      nextContinuationToken: page.data.nextBefore,
    };
  }

  if (provider === "huggingface") {
    const config = await ConfigService.getSystemConfig(context);
    const hfConfig = resolveHuggingFaceConfig(config);
    if (!hfConfig)
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: "HuggingFace 未配置",
      };

    const folder = normalizeFolderPath(data.folder ?? "");
    const result = await HuggingFaceChannelApi.listHuggingFaceDirectory(
      hfConfig,
      folder,
    );

    if (result.error) {
      console.error(
        JSON.stringify({
          message: "huggingface list failed",
          error: result.error.message,
        }),
      );
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: result.error.message,
      };
    }

    return {
      files: withAccessUrls(config, provider, result.data.files),
      // Malformed `//` paths are skipped so a click can never produce
      // `folder=…//` and leave the directory impossible to enter.
      folders: result.data.folders.filter((f) => !f.key.includes("//")),
      nextContinuationToken: null,
    };
  }

  if (provider === "webdav") {
    const config = await ConfigService.getSystemConfig(context);
    const davConfig = resolveWebDAVConfig(config);
    if (!davConfig)
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: "WebDAV 未配置",
      };

    const folder = normalizeFolderPath(data.folder ?? "");
    const result = await WebDavChannelApi.listWebDavDirectory(
      davConfig,
      folder,
    );

    if (result.error) {
      console.error(
        JSON.stringify({
          message: "webdav list failed",
          error: result.error.message,
        }),
      );
      return {
        files: [],
        folders: [],
        nextContinuationToken: null,
        error: result.error.message,
      };
    }

    return {
      files: withAccessUrls(config, provider, result.data.files),
      // Malformed `//` paths are skipped so a click can never produce
      // `folder=…//` and leave the directory impossible to enter.
      folders: result.data.folders.filter((f) => !f.key.includes("//")),
      nextContinuationToken: null,
    };
  }

  return { files: [], folders: [], nextContinuationToken: null };
}

export async function deleteExternalFiles(
  context: DbContext & { executionCtx: ExecutionContext },
  data: DeleteExternalFilesInput,
  // Captured by a parent service operation, never deserialized from client input.
  options: { expectedRemoteIdentity?: string | null } = {},
): Promise<{
  deleted: number;
  skipped: number;
  deletedKeys: string[];
  skippedKeys: string[];
  failedKeys: string[];
}> {
  const provider = normalizeNativeProvider(data.providerId);
  const requested = [...new Set(data.keys)];
  const deletedKeys: string[] = [],
    skippedKeys: string[] = [],
    failedKeys: string[] = [];
  for (const key of requested) {
    try {
      const record = await MediaRepo.getMediaByKey(context.db, key);
      if (record && normalizeNativeProvider(record.provider) !== provider) {
        skippedKeys.push(key);
        continue;
      }
      if ((await getAllMediaReferenceKeys(context, [key], provider)).length) {
        skippedKeys.push(key);
        continue;
      }
      // A retry uses its saved URL even when the last metadata reconciliation already succeeded.
      const previous = await MediaReferences.getMediaDeletion(
        context.db,
        provider,
        key,
      );
      const config = await ConfigService.getSystemConfig(context);
      let url = record?.url ?? previous?.url;
      if (!url && provider === "s3") {
        const cfg = resolveS3ConfigForMedia(config);
        if (cfg) url = buildS3PublicUrl(cfg, key);
      }
      if (!url && provider === "huggingface") {
        const cfg = resolveHuggingFaceConfig(config);
        if (cfg)
          url = HuggingFaceChannelApi.buildHfResolveUrl(cfg.repo!.trim(), key);
      }
      if (!url && provider === "webdav") {
        const cfg = resolveWebDAVConfig(config);
        if (cfg) url = WebDavChannelApi.buildWebDavPublicUrl(cfg, key);
      }
      if (!url) {
        failedKeys.push(key);
        continue;
      }
      const reserved = await reserveMediaCleanup(context, {
        provider,
        key,
        url,
        media: record,
        expectedRemoteIdentity: options.expectedRemoteIdentity,
      });
      if (reserved.error) {
        (reserved.error.reason === "MEDIA_IN_USE"
          ? skippedKeys
          : failedKeys
        ).push(key);
        continue;
      }
      const result = await executeMediaCleanup(context, reserved.data);
      (result.error ? failedKeys : deletedKeys).push(key);
    } catch {
      failedKeys.push(key);
    }
  }
  return {
    deleted: deletedKeys.length,
    skipped: skippedKeys.length + failedKeys.length,
    deletedKeys,
    skippedKeys,
    failedKeys,
  };
}

/** Explicit retries never acquire a new target or a new remote version. */
export async function retryMediaCleanup(
  context: DbContext & { executionCtx: ExecutionContext },
  input: { providerId: string; key: string },
) {
  const reservation = await MediaReferences.getMediaDeletion(
    context.db,
    input.providerId,
    input.key,
  );
  return reservation
    ? executeMediaCleanup(context, reservation)
    : err({ reason: "MEDIA_CLEANUP_NOT_FOUND" });
}

export async function createExternalFolder(
  context: DbContext & { executionCtx: ExecutionContext },
  data: { providerId: string; name: string; parent?: string },
): Promise<Result<{ key: string; name: string }, { reason: string }>> {
  if (data.providerId === "s3") {
    const config = await ConfigService.getSystemConfig(context);
    const s3Config = resolveS3ConfigForMedia(config);
    if (!s3Config) return err({ reason: "S3 未配置" });

    const name = data.name.replace(/^\/+|\/+$/g, "").trim();
    if (!name || name.includes("/"))
      return err({ reason: "MEDIA_INVALID_FOLDER_NAME" });

    const parent = normalizeFolderPath(data.parent ?? "");
    const folderKey = joinFolderKey(parent, name);

    // joinFolderKey already ends with a single trailing slash — this creates
    // a real zero-byte folder marker object in the bucket.
    const result = await uploadToS3(s3Config, {
      key: folderKey,
      body: new ArrayBuffer(0),
      contentType: "application/x-directory",
    });

    if (result.error) {
      console.error(
        JSON.stringify({
          message: "s3 create folder failed",
          error: result.error.message,
        }),
      );
      return err({ reason: "S3_FOLDER_CREATE_FAILED" });
    }

    return ok({ key: folderKey, name });
  }

  if (data.providerId === "huggingface") {
    const config = await ConfigService.getSystemConfig(context);
    const hfConfig = resolveHuggingFaceConfig(config);
    if (!hfConfig) return err({ reason: "HuggingFace 未配置" });

    const name = data.name.replace(/^\/+|\/+$/g, "").trim();
    if (!name || name.includes("/"))
      return err({ reason: "MEDIA_INVALID_FOLDER_NAME" });

    const parent = normalizeFolderPath(data.parent ?? "");
    const folderPath = normalizeFolderPath(joinFolderKey(parent, name));

    const result = await HuggingFaceChannelApi.createHuggingFaceFolder(
      hfConfig,
      folderPath,
    );
    if (result.error) {
      console.error(
        JSON.stringify({
          message: "huggingface create folder failed",
          error: result.error.message,
        }),
      );
      return err({ reason: "HUGGINGFACE_FOLDER_CREATE_FAILED" });
    }

    return ok({ key: folderPath, name });
  }

  if (data.providerId === "webdav") {
    const config = await ConfigService.getSystemConfig(context);
    const davConfig = resolveWebDAVConfig(config);
    if (!davConfig) return err({ reason: "WebDAV 未配置" });

    const name = data.name.replace(/^\/+|\/+$/g, "").trim();
    if (!name || name.includes("/"))
      return err({ reason: "MEDIA_INVALID_FOLDER_NAME" });

    const parent = normalizeFolderPath(data.parent ?? "");
    const folderPath = normalizeFolderPath(joinFolderKey(parent, name));

    const result = await WebDavChannelApi.ensureWebDavFolder(
      davConfig,
      folderPath,
    );
    if (result.error) {
      console.error(
        JSON.stringify({
          message: "webdav create folder failed",
          error: result.error.message,
        }),
      );
      return err({ reason: "WEBDAV_FOLDER_CREATE_FAILED" });
    }

    return ok({ key: folderPath, name });
  }

  return err({ reason: "UNSUPPORTED_PROVIDER" });
}

function buildS3PublicUrl(cfg: S3Config, key: string): string {
  const base = (
    cfg.publicUrl?.trim() || `${cfg.endpoint.replace(/\/+$/, "")}/${cfg.bucket}`
  ).replace(/\/+$/, "");
  const encoded = key
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `${base}/${encoded}`;
}

function guessMimeFromKey(key: string): string {
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
  };
  return map[ext] ?? "application/octet-stream";
}

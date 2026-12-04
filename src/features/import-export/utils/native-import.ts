import { sanitizeCommentContent } from "@/features/comments/utils/comment-content";
import {
  controlledMediaUrl,
  mediaIdentityKey,
  normalizeMediaIdentity,
} from "@/features/media/utils/post-media-access";
import type { Locale } from "@/lib/i18n";
import { m } from "@/paraglide/messages";
import {
  cleanupIncompleteImports,
  commitImportPost,
  readImportCheckpoint,
  reserveImportPost,
  resolveArchiveUsers,
} from "../data/native-import.data";
import type {
  ArchiveMedia,
  ArchivePost,
  NativeArchive,
} from "../native-archive.schema";
import {
  ImportValidationError,
  validateNativeArchive,
} from "../native-archive.schema";
import { isPrivateTaskStorageKey } from "../private-storage";
import { normalizeArchivePublication } from "./archive-public-snapshot";
import {
  archiveUrlMapper,
  collectArchiveMediaReferences,
  mapArchiveStrings,
} from "./native-export";
import { assertArchivePath, readJsonFile } from "./zip";

export function readNativeArchive(
  files: Record<string, Uint8Array>,
): NativeArchive | null {
  const manifest = readJsonFile<{ version?: string }>(files, "manifest.json");
  if (!manifest || manifest.version === "1.0") return null;
  if (manifest.version !== "2.0")
    throw new ImportValidationError("Unsupported native archive version");
  const archive = validateNativeArchive(readJsonFile(files, "backup.json"));
  const paths = new Set<string>();
  const identities = new Set<string>();
  for (const media of archive.media) {
    assertArchivePath(media.path);
    const identity = normalizeMediaIdentity(media.provider, media.key);
    if (
      !media.path.startsWith("media/") ||
      paths.has(media.path) ||
      !identity ||
      identities.has(mediaIdentityKey(identity)) ||
      (identity.provider === "r2" && isPrivateTaskStorageKey(identity.key)) ||
      !Object.hasOwn(files, media.path) ||
      files[media.path].byteLength !== media.sizeInBytes
    )
      throw new ImportValidationError("Invalid or missing archive media");
    paths.add(media.path);
    identities.add(mediaIdentityKey(identity));
  }
  const references = archive.media.map((media) => ({
    ...media,
    url: controlledMediaUrl(media),
  }));
  for (const key of collectArchiveMediaReferences(
    [archive.posts, archive.comments],
    references,
    archive.origins,
  ).keys()) {
    if (!identities.has(key))
      throw new ImportValidationError(
        "Managed media is missing from native archive",
      );
  }
  return archive;
}

export function restoredMediaKey(
  taskId: string,
  entryId: string,
  media: ArchiveMedia,
) {
  // Both IDs are generated/validated identities, never archive paths.
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(taskId))
    throw new ImportValidationError("Invalid import task identity");
  const safeEntry = [...new TextEncoder().encode(entryId)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const suffix =
    /\.([a-z0-9]{1,10})$/i.exec(media.fileName)?.[1]?.toLowerCase() ?? "bin";
  return `restored/${taskId}/${safeEntry}/${media.id}.${suffix}`;
}

export async function restoreNativePost(
  env: Env,
  files: Record<string, Uint8Array>,
  archive: NativeArchive,
  source: ArchivePost,
  taskId: string,
  entryId: string,
  locale: Locale,
  initialWarnings: string[] = [],
) {
  source = normalizeArchivePublication(source);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(source.slug))
    throw new ImportValidationError("Invalid Post slug");
  const prior = await readImportCheckpoint(env, taskId, entryId);
  if (prior?.phase === "completed")
    return { title: prior.title, slug: prior.slug, warnings: prior.warnings };
  const warnings = [...initialWarnings];
  const sourceComments = archive.comments.filter(
    (comment) => comment.postId === source.id,
  );
  const userMap = await resolveArchiveUsers(env, [
    source.authorEmail,
    ...sourceComments.map((comment) => comment.userEmail),
  ]);
  const mappedUser = (email: string | null) =>
    email ? (userMap.get(email.trim().toLowerCase()) ?? null) : null;
  const authorId = mappedUser(source.authorEmail);
  if (!authorId)
    warnings.push(
      m.import_export_import_warning_author_unresolved(
        { title: source.title },
        { locale },
      ),
    );
  if (source.visibility === "password")
    warnings.push(
      m.import_export_import_warning_password_not_preserved(
        { title: source.title },
        { locale },
      ),
    );
  const aliases = archive.media.map((media) => ({
    ...media,
    url: controlledMediaUrl(media),
  }));
  const needed = collectArchiveMediaReferences(
    [
      source.contentJson,
      source.publicContentJson,
      source.publicSnapshotJson,
      source.title,
      source.summary,
      sourceComments.map((comment) => comment.content),
    ],
    aliases,
    archive.origins,
  );
  const media = archive.media
    .filter((item) => {
      const identity = normalizeMediaIdentity(item.provider, item.key);
      return identity && needed.has(mediaIdentityKey(identity));
    })
    .map((item) => ({
      ...item,
      targetKey: restoredMediaKey(taskId, entryId, item),
    }));
  if (media.length !== needed.size)
    throw new ImportValidationError("Missing managed media for Post");
  const targets = new Map(
    media.map((item) => [
      mediaIdentityKey(normalizeMediaIdentity(item.provider, item.key)!),
      item.targetKey,
    ]),
  );
  const rewrite = archiveUrlMapper(
    aliases,
    archive.origins,
    (item) =>
      `/images/${targets.get(mediaIdentityKey(normalizeMediaIdentity(item.provider, item.key)!))!}`,
  );
  const post = mapArchiveStrings(source, rewrite);
  // A published Post without an archived snapshot cannot be repaired with the editable body.
  if (post.status === "published" && post.publicContentJson === null) {
    post.status = "draft";
    warnings.push(
      m.import_export_import_warning_legacy_snapshot(
        { title: post.title },
        { locale },
      ),
    );
  }
  const comments = [];
  for (const comment of sourceComments) {
    const userId = mappedUser(comment.userEmail);
    if (!userId && comment.userEmail)
      warnings.push(
        m.import_export_import_warning_comment_user(
          { id: String(comment.id) },
          { locale },
        ),
      );
    comments.push({
      ...comment,
      content: sanitizeCommentContent(
        mapArchiveStrings(comment.content, rewrite),
      ),
      userId,
    });
  }
  const checkpoint = await reserveImportPost(
    env,
    taskId,
    entryId,
    post,
    authorId,
    warnings,
    media.map((item) => item.targetKey),
  );
  if (!checkpoint)
    return { title: post.title, slug: post.slug, skipped: true, warnings };
  if (checkpoint.phase === "completed")
    return {
      title: checkpoint.title,
      slug: checkpoint.slug,
      warnings: checkpoint.warnings,
    };
  try {
    for (const item of media) {
      const bytes = files[item.path];
      if (!bytes || bytes.byteLength !== item.sizeInBytes)
        throw new ImportValidationError("Missing archive media bytes");
      await env.R2.put(item.targetKey, bytes, {
        httpMetadata: { contentType: item.mimeType },
        customMetadata: { importTask: taskId, originalName: item.fileName },
      });
    }
    await commitImportPost(
      env,
      taskId,
      entryId,
      post,
      authorId,
      comments,
      archive.pageViews.filter((view) => view.postId === source.id),
      media,
      checkpoint,
    );
  } catch (error) {
    const current = await readImportCheckpoint(env, taskId, entryId);
    if (
      current?.phase === "rolled-back" &&
      current.checkpointToken === checkpoint.checkpointToken
    )
      await cleanupIncompleteImports(env, taskId);
    throw error;
  }
  return { title: post.title, slug: post.slug, warnings };
}

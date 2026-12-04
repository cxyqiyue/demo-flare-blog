import { z } from "zod";
import { NullableJsonContentSchema } from "@/features/posts/schema/json-content.schema";
import {
  COMMENT_STATUSES,
  POST_STATUSES,
  POST_VISIBILITIES,
} from "@/lib/db/schema";

const date = z.string().datetime();
const nullableDate = date.nullable();
const named = z
  .object({ name: z.string().min(1).max(200), createdAt: date })
  .strict();
const content = NullableJsonContentSchema;
const archiveSlug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/)
  .max(200);
// Snapshot IDs are archive-local hints only; restore resolves taxonomy names in its transaction.
export const ArchivePublicSnapshotSchema = z
  .object({
    version: z.literal(1),
    title: z.string().max(1000),
    summary: z.string().nullable(),
    slug: archiveSlug,
    readTimeInMinutes: z.number().int().nonnegative(),
    publishedAt: z.number().int().nullable(),
    updatedAt: z.number().int(),
    contentJson: content,
    category: z
      .object({
        id: z.number().int().positive(),
        name: z.string().min(1).max(200),
      })
      .strict()
      .nullable(),
    tags: z
      .array(
        z
          .object({
            id: z.number().int().positive(),
            name: z.string().min(1).max(200),
            createdAt: z.number().int(),
          })
          .strict(),
      )
      .max(200),
    provenance: z
      .object({
        metadata: z.enum(["publication", "legacy-current-public-behavior"]),
        body: z.enum([
          "publication",
          "legacy-public-content",
          "proven-publish-revision",
          "unavailable",
        ]),
      })
      .strict(),
  })
  .strict();
export const ArchiveMediaSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
    provider: z.string().min(1).max(100),
    key: z.string().min(1).max(1024),
    path: z.string().min(1).max(1024),
    fileName: z.string().max(1024),
    mimeType: z.string().max(200),
    sizeInBytes: z.number().int().nonnegative(),
    createdAt: date,
  })
  .strict();
export const ArchivePostSchema = z
  .object({
    id: z.number().int().positive(),
    title: z.string().max(1000),
    slug: z.string().min(1).max(200),
    summary: z.string().nullable(),
    status: z.enum(POST_STATUSES),
    visibility: z.enum(POST_VISIBILITIES),
    authorEmail: z.string().email().nullable(),
    contentJson: content,
    publicContentJson: content,
    // Optional additions keep existing v2 archives readable without inventing publication metadata.
    publicSnapshotJson: ArchivePublicSnapshotSchema.nullable().optional(),
    publicSlug: archiveSlug.nullable().optional(),
    publicTags: z.array(named).max(200).optional(),
    publicContentRenderVersion: z.string().nullable(),
    passwordChannel: z.string().nullable(),
    passwordHint: z.string().nullable(),
    readTimeInMinutes: z.number().int().nonnegative(),
    publishedAt: nullableDate,
    pinnedAt: nullableDate,
    createdAt: date,
    updatedAt: date,
    tags: z.array(named).max(200),
    category: named.nullable(),
    publicCategory: named.nullable(),
  })
  .strict();
export const ArchiveCommentSchema = z
  .object({
    id: z.number().int().positive(),
    postId: z.number().int().positive(),
    rootId: z.number().int().positive().nullable(),
    replyToCommentId: z.number().int().positive().nullable(),
    content,
    status: z.enum(COMMENT_STATUSES),
    aiReason: z.string().nullable(),
    userEmail: z.string().email().nullable(),
    createdAt: date,
    updatedAt: date,
  })
  .strict();
export const NativeArchiveSchema = z
  .object({
    version: z.literal("2.0"),
    origins: z.array(z.string().url()).max(10),
    posts: z.array(ArchivePostSchema).max(500),
    comments: z.array(ArchiveCommentSchema).max(10000),
    pageViews: z
      .array(
        z
          .object({
            postId: z.number().int().positive(),
            visitorHash: z.string().min(1).max(500),
            createdAt: date,
          })
          .strict(),
      )
      .max(50000),
    media: z.array(ArchiveMediaSchema).max(2000),
  })
  .strict();
export type NativeArchive = z.infer<typeof NativeArchiveSchema>;
export type ArchivePost = z.infer<typeof ArchivePostSchema>;
export type ArchiveComment = z.infer<typeof ArchiveCommentSchema>;
export type ArchiveMedia = z.infer<typeof ArchiveMediaSchema>;

export class ImportValidationError extends Error {}

export function assertJsonBudget(
  value: unknown,
  depth = 0,
  count = { value: 0 },
): void {
  if (depth > 64 || ++count.value > 250000)
    throw new ImportValidationError("Archive JSON complexity budget exceeded");
  if (Array.isArray(value))
    for (const child of value) assertJsonBudget(child, depth + 1, count);
  else if (value && typeof value === "object")
    for (const child of Object.values(value))
      assertJsonBudget(child, depth + 1, count);
}

export function validateNativeArchive(value: unknown): NativeArchive {
  assertJsonBudget(value);
  const archive = NativeArchiveSchema.parse(value);
  const posts = new Set(archive.posts.map((post) => post.id));
  const comments = new Map(
    archive.comments.map((comment) => [comment.id, comment]),
  );
  if (
    posts.size !== archive.posts.length ||
    comments.size !== archive.comments.length ||
    new Set(archive.posts.map((post) => post.slug)).size !== posts.size ||
    new Set(archive.media.map((media) => media.id)).size !==
      archive.media.length
  )
    throw new ImportValidationError("Duplicate archive entity identity");
  const slugs = new Map<string, number>();
  for (const post of archive.posts) {
    if (
      post.publicSnapshotJson &&
      post.publicSlug != null &&
      post.publicSlug !== post.publicSnapshotJson.slug
    )
      throw new ImportValidationError("Public snapshot slug mismatch");
    if (
      post.publicSnapshotJson &&
      JSON.stringify(post.publicContentJson) !==
        JSON.stringify(post.publicSnapshotJson.contentJson)
    )
      throw new ImportValidationError("Public snapshot body mismatch");
    for (const slug of [
      post.slug,
      post.publicSlug,
      post.publicSnapshotJson?.slug,
    ]) {
      if (slug == null) continue;
      if (slugs.has(slug) && slugs.get(slug) !== post.id)
        throw new ImportValidationError("Duplicate archive slug reservation");
      slugs.set(slug, post.id);
    }
    for (const tags of [
      post.tags,
      post.publicTags ?? [],
      post.publicSnapshotJson?.tags ?? [],
    ])
      if (new Set(tags.map((tag) => tag.name)).size !== tags.length)
        throw new ImportValidationError("Duplicate archive taxonomy name");
  }
  const checkedReplies = new Set<number>();
  for (const comment of archive.comments) {
    if (!posts.has(comment.postId))
      throw new ImportValidationError("Comment targets missing Post");
    const root = comment.rootId === null ? null : comments.get(comment.rootId);
    const reply =
      comment.replyToCommentId === null
        ? null
        : comments.get(comment.replyToCommentId);
    if (
      (comment.rootId !== null &&
        (!root ||
          root.postId !== comment.postId ||
          root.rootId !== null ||
          root.id === comment.id)) ||
      (comment.replyToCommentId !== null &&
        (!reply ||
          reply.postId !== comment.postId ||
          !root ||
          (reply.id !== root.id && reply.rootId !== root.id)))
    )
      throw new ImportValidationError("Invalid comment tree");
    const seen = new Set([comment.id]);
    let next = reply;
    while (next && !checkedReplies.has(next.id)) {
      if (seen.has(next.id))
        throw new ImportValidationError("Cyclic comment tree");
      seen.add(next.id);
      next =
        next.replyToCommentId === null
          ? null
          : comments.get(next.replyToCommentId);
    }
    for (const id of seen) checkedReplies.add(id);
  }
  if (archive.pageViews.some((view) => !posts.has(view.postId)))
    throw new ImportValidationError("Pageview targets missing Post");
  return archive;
}

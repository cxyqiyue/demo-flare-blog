import type { JSONContent } from "@tiptap/react";
import { and, asc, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import * as Comments from "@/features/comments/comments.service";
import * as Dashboard from "@/features/dashboard/service/dashboard.service";
import { markdownToJsonContent } from "@/features/import-export/utils/markdown-parser";
import { jsonContentToMarkdown } from "@/features/import-export/utils/markdown-serializer";
import {
  ACCEPTED_IMAGE_TYPES,
  MAX_FILE_SIZE,
} from "@/features/media/media.schema";
import * as Media from "@/features/media/service/media.service";
import { CreateMomentInputSchema } from "@/features/moments/moments.schema";
import * as Moments from "@/features/moments/moments.service";
import type { UpdatePostInput } from "@/features/posts/schema/posts.schema";
import * as Revisions from "@/features/posts/services/post-revisions.service";
import * as Posts from "@/features/posts/services/posts.service";
import * as Tags from "@/features/tags/tags.service";
import { isSuperAdmin } from "@/lib/auth/access";
import { CategoriesTable } from "@/lib/db/schema/categories.table";
import { MomentsTable } from "@/lib/db/schema/moments.table";
import {
  AgentApiError,
  type CommentCreateSchema,
  type MomentFieldsSchema,
  type MomentUpdateSchema,
  type PostActionSchema,
  type PostCreateSchema,
  type PostUpdateSchema,
  unwrapResult,
} from "./contracts";
import { commentDto, dateDto, mediaDto, momentDto, postDto } from "./dto";
import type { serviceContext } from "./security";

type Context = ReturnType<typeof serviceContext>;
function notFound(): never {
  throw new AgentApiError("NOT_FOUND", 404, "Resource not found.");
}
export async function readPost(context: Context, id: number) {
  const post = await Posts.findPostById(context, { id });
  if (!post) return notFound();
  return postDto(post);
}
export async function listPosts(
  context: Context,
  input: {
    offset: number;
    limit: number;
    status?: "draft" | "published";
    search?: string;
  },
) {
  const [items, total] = await Promise.all([
    Posts.getPosts(context, input),
    Posts.getPostsCount(context, input),
  ]);
  return {
    items: items.map((row) => {
      if (!row.saveToken)
        throw new AgentApiError(
          "INTERNAL_ERROR",
          500,
          "Managed Post state is unavailable. Read the Post before writing.",
        );
      return postDto({ ...row, saveToken: row.saveToken });
    }),
    total,
    offset: input.offset,
    limit: input.limit,
  };
}
/** Preserve actual newlines and literal escapes exactly as received from JSON. */
export async function postFields(
  input: z.infer<typeof PostCreateSchema>,
): Promise<UpdatePostInput["data"]> {
  const {
    contentMarkdown,
    publishedAt,
    password,
    readTimeInMinutes,
    ...fields
  } = input;
  return {
    ...fields,
    ...(contentMarkdown !== undefined
      ? { contentJson: await markdownToJsonContent(contentMarkdown) }
      : {}),
    ...(publishedAt !== undefined
      ? { publishedAt: publishedAt === null ? null : new Date(publishedAt) }
      : {}),
    ...(password !== undefined ? { password: password ?? "" } : {}),
    ...(readTimeInMinutes !== undefined && readTimeInMinutes !== null
      ? { readTimeInMinutes }
      : {}),
  };
}
export async function createPost(
  context: Context,
  input: z.infer<typeof PostCreateSchema>,
) {
  // Parse/conversion precedes allocating a draft, so invalid Markdown cannot leave a draft behind.
  const data = await postFields(input);
  const { id } = await Posts.createEmptyPost(context);
  const current = await readPost(context, id);
  if (Object.keys(data).length)
    unwrapResult(
      await Posts.updatePost(context, {
        id,
        saveToken: current.saveToken,
        data,
      }),
    );
  return readPost(context, id);
}
export async function updatePost(
  context: Context,
  id: number,
  input: z.infer<typeof PostUpdateSchema>,
) {
  unwrapResult(
    await Posts.updatePost(context, {
      id,
      saveToken: input.saveToken,
      data: await postFields(input.data),
    }),
  );
  return readPost(context, id);
}
export async function postAction(
  context: Context,
  id: number,
  input: z.infer<typeof PostActionSchema>,
) {
  const current = await readPost(context, id);
  if (current.saveToken !== input.saveToken)
    throw new AgentApiError(
      "POST_SAVE_CONFLICT",
      409,
      "Read the current Post and reconcile before applying the action.",
    );
  let token = input.saveToken;
  const status =
    input.action === "publish"
      ? "published"
      : input.action === "unpublish"
        ? "draft"
        : current.status;
  if (status !== current.status) {
    const updated = unwrapResult(
      await Posts.updatePost(context, {
        id,
        saveToken: token,
        data: { status },
      }),
    );
    token = updated.saveToken;
  }
  unwrapResult(
    await Posts.startPostProcessWorkflow(context, {
      id,
      saveToken: token,
      status,
      clientToday: input.clientToday ?? new Date().toISOString().slice(0, 10),
    }),
  );
  return readPost(context, id);
}
export async function listRevisions(context: Context, postId: number) {
  await readPost(context, postId);
  return (await Revisions.listPostRevisions(context, { postId })).map(
    (row) => ({
      id: row.id,
      postId: row.postId,
      title: row.title,
      summary: row.summary,
      reason: row.reason,
      restoredFromRevisionId: row.restoredFromRevisionId,
      createdAt: dateDto(row.createdAt),
    }),
  );
}
export async function readRevision(
  context: Context,
  postId: number,
  revisionId: number,
) {
  const row = await Revisions.findPostRevisionById(context, {
    postId,
    revisionId,
  });
  if (!row) return notFound();
  const snapshot = row.snapshotJson;
  return {
    id: row.id,
    postId: row.postId,
    reason: row.reason,
    createdAt: dateDto(row.createdAt),
    snapshot: {
      title: snapshot.title,
      summary: snapshot.summary,
      slug: snapshot.slug,
      status: snapshot.status,
      publishedAt: snapshot.publishedAt,
      readTimeInMinutes: snapshot.readTimeInMinutes,
      tagIds: snapshot.tagIds,
      categoryId: snapshot.categoryId ?? null,
      contentMarkdown: snapshot.contentJson
        ? jsonContentToMarkdown(snapshot.contentJson)
        : "",
    },
  };
}
export async function restoreRevision(
  context: Context,
  postId: number,
  revisionId: number,
  saveToken: string,
) {
  unwrapResult(
    await Revisions.restorePostRevision(context, {
      postId,
      revisionId,
      saveToken,
    }),
  );
  return readPost(context, postId);
}
export async function listTaxonomy(context: Context) {
  const [tags, categories] = await Promise.all([
    Tags.getTags(context),
    context.db
      .select({ id: CategoriesTable.id, name: CategoriesTable.name })
      .from(CategoriesTable)
      .orderBy(asc(CategoriesTable.name)),
  ]);
  return {
    tags: tags.map((tag) => ({ id: tag.id, name: tag.name })),
    categories,
  };
}
export async function readMoment(context: Context, id: number) {
  const row = await context.db
    .select()
    .from(MomentsTable)
    .where(
      and(
        eq(MomentsTable.id, id),
        isSuperAdmin(context.session.user, context.env)
          ? undefined
          : eq(MomentsTable.authorUserId, context.session.user.id),
      ),
    )
    .get();
  if (!row) return notFound();
  return momentDto(row);
}
export async function listMoments(
  context: Context,
  input: { offset: number; limit: number },
) {
  const rows = await context.db
    .select()
    .from(MomentsTable)
    .where(
      isSuperAdmin(context.session.user, context.env)
        ? undefined
        : eq(MomentsTable.authorUserId, context.session.user.id),
    )
    .orderBy(desc(MomentsTable.id))
    .limit(input.limit + 1)
    .offset(input.offset);
  return {
    items: rows.slice(0, input.limit).map(momentDto),
    hasNextPage: rows.length > input.limit,
    offset: input.offset,
    limit: input.limit,
  };
}
async function momentFields(input: z.infer<typeof MomentFieldsSchema>) {
  const parsed = CreateMomentInputSchema.safeParse({
    content: await markdownToJsonContent(input.contentMarkdown),
    images: input.images,
    videoUrl: input.videoUrl,
  });
  if (!parsed.success)
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "Invalid Moment content, images, or video URL.",
    );
  return parsed.data;
}
export async function createMoment(
  context: Context,
  input: z.infer<typeof MomentFieldsSchema>,
) {
  return momentDto(
    unwrapResult(
      await Moments.createMoment(context, await momentFields(input)),
    ),
  );
}
export async function updateMoment(
  context: Context,
  id: number,
  input: z.infer<typeof MomentUpdateSchema>,
) {
  unwrapResult(
    await Moments.updateMoment(context, {
      id,
      saveToken: input.saveToken,
      ...(await momentFields(input)),
    }),
  );
  return readMoment(context, id);
}
export async function createComment(
  context: Context,
  input: z.infer<typeof CommentCreateSchema>,
) {
  const { content, ...target } = input;
  const doc: JSONContent = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: content }] },
    ],
  };
  return commentDto(
    unwrapResult(
      await Comments.createComment(context, { ...target, content: doc }),
    ),
  );
}
export async function analytics(context: Context) {
  const result = await Dashboard.getDashboardStats(context);
  return {
    stats: {
      pendingComments: result.stats.pendingComments,
      publishedPosts: result.stats.publishedPosts,
      drafts: result.stats.drafts,
    },
    trafficByRange: result.trafficByRange,
  };
}
export async function uploadMedia(
  context: Context,
  form: FormData,
  origin: string,
) {
  const keys = [...form.keys()];
  if (
    keys.some((key) => key !== "image" && key !== "folder") ||
    new Set(keys).size !== keys.length
  )
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "Only one image and an optional folder are accepted.",
    );
  const file = form.get("image");
  const folder = form.get("folder") ?? "";
  if (
    !(file instanceof File) ||
    typeof folder !== "string" ||
    folder.length > 500 ||
    /(^|\/)\.\.(\/|$)|\\/.test(folder)
  )
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "Invalid image or folder.",
    );
  if (file.size > MAX_FILE_SIZE)
    throw new AgentApiError(
      "FILE_TOO_LARGE",
      413,
      "Images may not exceed 10 MiB.",
    );
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type))
    throw new AgentApiError(
      "UNSUPPORTED_MEDIA_TYPE",
      415,
      "Use JPEG, PNG, WebP, or GIF.",
    );
  return mediaDto(
    unwrapResult(await Media.upload(context, { file, folder, origin })),
  );
}

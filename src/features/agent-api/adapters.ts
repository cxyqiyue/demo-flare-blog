import { asc } from "drizzle-orm";
import type { z } from "zod";
import { markdownToJsonContent } from "@/features/import-export/utils/markdown-parser";
import { jsonContentToMarkdown } from "@/features/import-export/utils/markdown-serializer";
import {
  ACCEPTED_IMAGE_TYPES,
  MAX_FILE_SIZE,
} from "@/features/media/media.schema";
import * as Media from "@/features/media/service/media.service";
import type { UpdatePostInput } from "@/features/posts/schema/posts.schema";
import * as Revisions from "@/features/posts/services/post-revisions.service";
import * as Posts from "@/features/posts/services/posts.service";
import * as Tags from "@/features/tags/tags.service";
import { CategoriesTable } from "@/lib/db/schema/categories.table";
import { type ArticleAction, AutomationStore } from "./automation";
import {
  AgentApiError,
  GenerateArticleSchema,
  GenerateSlugSchema,
  PostActionSchema,
  PostCreateSchema,
  type PostPatchFieldsSchema,
  PostUpdateSchema,
  PostUploadSchema,
  PreviewSummarySchema,
  TaxonomyAssignmentSchema,
  TokenInputSchema,
  unwrapResult,
} from "./contracts";
import { dateDto, mediaDto, postDto } from "./dto";
import type { serviceContext } from "./security";

type Context = Omit<ReturnType<typeof serviceContext>, "auth">;
function notFound(): never {
  throw new AgentApiError("NOT_FOUND", 404, "Post or Post revision not found.");
}
function automationIdentity(context: Context) {
  if (!context.automation)
    throw new AgentApiError(
      "AUTOMATION_REQUIRED",
      403,
      "Use an authenticated Post automation connection.",
    );
  return context.automation;
}
async function authorizeWrite(
  context: Context,
  postId: number,
  input: z.infer<typeof TokenInputSchema>,
  action: ArticleAction,
  revisionId?: number,
) {
  await new AutomationStore(context.env.DB).authorizeWrite(
    automationIdentity(context),
    {
      postId,
      saveToken: input.saveToken,
      action,
      ...(input.approvalId ? { approvalId: input.approvalId } : {}),
      ...(revisionId === undefined ? {} : { revisionId }),
    },
  );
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
/** Preserve literal escapes; rich editor JSON is never round-tripped through Markdown. */
export async function postFields(
  input:
    | z.infer<typeof PostCreateSchema>
    | z.infer<typeof PostPatchFieldsSchema>,
): Promise<UpdatePostInput["data"]> {
  const { contentMarkdown, publishedAt, pinnedAt, ...fields } = input;
  return {
    ...fields,
    ...(contentMarkdown !== undefined
      ? { contentJson: await markdownToJsonContent(contentMarkdown) }
      : {}),
    ...(publishedAt !== undefined
      ? { publishedAt: publishedAt === null ? null : new Date(publishedAt) }
      : {}),
    ...(pinnedAt !== undefined
      ? { pinnedAt: pinnedAt === null ? null : new Date(pinnedAt) }
      : {}),
  };
}
export async function createPost(
  context: Context,
  raw: z.infer<typeof PostCreateSchema>,
) {
  const input = PostCreateSchema.parse(raw);
  const identity = automationIdentity(context);
  // Validate/convert before allocating. The seed is owned by the real actor.
  const data = await postFields(input);
  const { id } = await Posts.createEmptyPost(context);
  // Failure leaves an uneditable draft; never return it as an approved working Post.
  await new AutomationStore(context.env.DB).recordDraft(identity, id);
  const current = await readPost(context, id);
  if (Object.keys(data).length) {
    await authorizeWrite(
      context,
      id,
      { saveToken: current.saveToken },
      "update",
    );
    unwrapResult(
      await Posts.updatePost(context, {
        id,
        saveToken: current.saveToken,
        data,
      }),
    );
  }
  return readPost(context, id);
}
export async function updatePost(
  context: Context,
  id: number,
  raw: z.infer<typeof PostUpdateSchema>,
) {
  const input = PostUpdateSchema.parse(raw);
  const data = await postFields(input.data);
  const action = input.data.pinnedAt === undefined ? "update" : "pin";
  await authorizeWrite(context, id, input, action);
  unwrapResult(
    await Posts.updatePost(context, { id, saveToken: input.saveToken, data }),
  );
  return readPost(context, id);
}
export async function deletePost(
  context: Context,
  id: number,
  raw: z.infer<typeof TokenInputSchema>,
) {
  const input = TokenInputSchema.parse(raw);
  await authorizeWrite(context, id, input, "delete");
  unwrapResult(
    await Posts.deletePost(context, { id, saveToken: input.saveToken }),
  );
  // A deleted Post has no replacement token; return the exact consumed state token.
  return { success: true, id, saveToken: input.saveToken };
}
export async function postAction(
  context: Context,
  id: number,
  raw: z.infer<typeof PostActionSchema>,
) {
  const input = PostActionSchema.parse(raw);
  const current = await readPost(context, id);
  if (current.saveToken !== input.saveToken)
    throw new AgentApiError(
      "POST_SAVE_CONFLICT",
      409,
      "Read the current Post and reconcile before applying the action.",
    );
  await authorizeWrite(context, id, input, input.action);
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
export async function assignTaxonomy(
  context: Context,
  id: number,
  raw: z.infer<typeof TaxonomyAssignmentSchema>,
) {
  const { saveToken, approvalId, ...data } =
    TaxonomyAssignmentSchema.parse(raw);
  return updatePost(context, id, { saveToken, approvalId, data });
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
      contentJson: snapshot.contentJson,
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
  approvalId?: string,
) {
  const input = TokenInputSchema.parse({ saveToken, approvalId });
  await authorizeWrite(context, postId, input, "restore", revisionId);
  unwrapResult(
    await Revisions.restorePostRevision(context, {
      postId,
      revisionId,
      saveToken,
    }),
  );
  return readPost(context, postId);
}
export async function createRevision(
  context: Context,
  postId: number,
  raw: z.infer<typeof TokenInputSchema>,
) {
  const input = TokenInputSchema.parse(raw);
  await authorizeWrite(context, postId, input, "backup");
  const created = unwrapResult(
    await Revisions.createPostRevision(context, {
      postId,
      saveToken: input.saveToken,
      reason: "manual",
    }),
  );
  const current = await readPost(context, postId);
  if (!created.revision)
    throw new AgentApiError(
      "INTERNAL_ERROR",
      500,
      "The revision was not returned. Read Post history before retrying.",
    );
  return {
    ...(await readRevision(context, postId, created.revision.id)),
    saveToken: current.saveToken,
  };
}
export async function deleteRevision(
  context: Context,
  postId: number,
  revisionId: number,
  raw: z.infer<typeof TokenInputSchema>,
) {
  const input = TokenInputSchema.parse(raw);
  await authorizeWrite(context, postId, input, "revision-delete", revisionId);
  const deleted = unwrapResult(
    await Revisions.deletePostRevisions(context, {
      postId,
      revisionIds: [revisionId],
      saveToken: input.saveToken,
    }),
  );
  return { ...deleted, saveToken: (await readPost(context, postId)).saveToken };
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
export async function generateSlug(
  context: Context,
  raw: z.infer<typeof GenerateSlugSchema>,
) {
  return Posts.generateSlug(context, GenerateSlugSchema.parse(raw));
}
export async function previewSummary(
  context: Context,
  raw: z.infer<typeof PreviewSummarySchema>,
) {
  const input = PreviewSummarySchema.parse(raw);
  const contentJson =
    input.contentMarkdown !== undefined
      ? await markdownToJsonContent(input.contentMarkdown)
      : (input.contentJson ?? null);
  return Posts.previewSummary(context, { contentJson });
}
export async function generateArticle(
  context: Context,
  raw: z.infer<typeof GenerateArticleSchema>,
) {
  return Posts.generateArticle(context, GenerateArticleSchema.parse(raw));
}
export async function uploadMedia(
  context: Context,
  postId: number,
  form: FormData,
  origin: string,
) {
  const keys = [...form.keys()];
  if (
    keys.some((key) => !["image", "saveToken", "approvalId"].includes(key)) ||
    new Set(keys).size !== keys.length
  )
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "Only one image, the Post saveToken and an optional approvalId are accepted.",
    );
  const input = PostUploadSchema.safeParse({
    saveToken: form.get("saveToken"),
    ...(form.has("approvalId") ? { approvalId: form.get("approvalId") } : {}),
  });
  const file = form.get("image");
  if (!input.success || !(file instanceof File))
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "A Post saveToken and one image file are required.",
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
  await readPost(context, postId);
  await authorizeWrite(context, postId, input.data, "upload");
  const uploaded = unwrapResult(
    await Media.upload(context, { file, folder: `posts/${postId}`, origin }),
  );
  return {
    ...mediaDto(uploaded),
    saveToken: (await readPost(context, postId)).saveToken,
  };
}

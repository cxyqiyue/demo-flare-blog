import { z } from "zod";
import { isSafeMomentImage } from "./images";

export const AGENT_SCOPES = [
  "posts:read",
  "posts:write",
  "moments:read",
  "moments:write",
  "taxonomy:read",
  "taxonomy:write",
  "comments:read",
  "comments:write",
  "media:read",
  "media:write",
  "analytics:read",
] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];
export const DEFAULT_AGENT_SCOPES: AgentScope[] = [
  "posts:read",
  "moments:read",
  "taxonomy:read",
  "comments:read",
  "media:read",
  "analytics:read",
];
export const ScopeSchema = z.enum(AGENT_SCOPES);
export const IdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
export const SaveTokenSchema = z.string().min(1).max(256);
export const RequestIdSchema = z.uuid();
export const KeyInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(ScopeSchema)
      .min(1)
      .max(AGENT_SCOPES.length)
      .default(DEFAULT_AGENT_SCOPES)
      .transform((scopes) => [...new Set(scopes)]),
    lifetimeDays: z.number().int().min(1).max(90).default(30),
    requestId: RequestIdSchema,
  })
  .strict();
export type KeyInput = z.infer<typeof KeyInputSchema>;
export const PairExchangeSchema = z
  .object({ code: z.string().min(20).max(80), requestId: RequestIdSchema })
  .strict();
export const PageSchema = z
  .object({
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export const PostListSchema = PageSchema.extend({
  status: z.enum(["draft", "published"]).optional(),
  search: z.string().max(200).optional(),
}).strict();
const PostFieldsSchema = z
  .object({
    title: z.string().max(300).optional(),
    summary: z.string().max(5000).nullable().optional(),
    slug: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[\p{L}\p{N}_-]+$/u)
      .optional(),
    contentMarkdown: z.string().max(500000).optional(),
    readTimeInMinutes: z.number().int().min(1).max(10000).optional(),
    status: z.enum(["draft", "published"]).optional(),
    publishedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    visibility: z.enum(["public", "private", "password"]).optional(),
    password: z.string().min(1).max(200).nullable().optional(),
    tagIds: z.array(IdSchema).max(100).optional(),
    categoryId: IdSchema.nullable().optional(),
  })
  .strict();
export const PostCreateSchema = PostFieldsSchema;
export const PostUpdateSchema = z
  .object({
    saveToken: SaveTokenSchema,
    data: PostFieldsSchema.refine(
      (value) => Object.keys(value).length > 0,
      "At least one field is required",
    ),
  })
  .strict();
export const TokenInputSchema = z
  .object({ saveToken: SaveTokenSchema })
  .strict();
export const PostActionSchema = TokenInputSchema.extend({
  action: z.enum(["publish", "unpublish", "sync"]),
  clientToday: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
}).strict();
export const TaxonomyAssignmentSchema = TokenInputSchema.extend({
  tagIds: z.array(IdSchema).max(100).optional(),
  categoryId: IdSchema.nullable().optional(),
})
  .strict()
  .refine(
    (value) => value.tagIds !== undefined || value.categoryId !== undefined,
    "An assignment is required",
  );
export const MomentImageSchema = z
  .string()
  .max(2000)
  .refine(isSafeMomentImage, "Use an HTTP(S) URL or a safe /images/ path");
export const MomentFieldsSchema = z
  .object({
    contentMarkdown: z.string().max(100000),
    images: z.array(MomentImageSchema).max(9).default([]),
    videoUrl: z.string().max(2000).nullable().optional(),
  })
  .strict();
export const MomentUpdateSchema = MomentFieldsSchema.extend({
  saveToken: SaveTokenSchema,
}).strict();
export const TagInputSchema = z
  .object({ name: z.string().trim().min(1).max(100) })
  .strict();
export const CommentListSchema = PageSchema.extend({
  status: z
    .enum(["pending", "published", "deleted", "verifying", "blocked"])
    .optional(),
  postId: IdSchema.optional(),
  momentId: IdSchema.optional(),
}).strict();
export const CommentCreateSchema = z
  .object({
    postId: IdSchema.optional(),
    momentId: IdSchema.optional(),
    content: z.string().trim().min(1).max(10000),
    rootId: IdSchema.optional(),
    replyToCommentId: IdSchema.optional(),
  })
  .strict()
  .refine(
    (data) => Number(!!data.postId) + Number(!!data.momentId) === 1,
    "Exactly one target is required",
  );
export const CommentModerateSchema = z
  .object({ status: z.enum(["pending", "published", "deleted", "blocked"]) })
  .strict();
export const MediaListSchema = PageSchema.extend({
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
  search: z.string().max(200).optional(),
}).strict();

export type ErrorStatus =
  | 400
  | 401
  | 403
  | 404
  | 409
  | 413
  | 415
  | 429
  | 500
  | 503;
export class AgentApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: ErrorStatus,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export function unwrapResult<T>(
  result:
    | { data: T; error?: null }
    | { data?: null; error: { reason: string } },
): NonNullable<T> {
  if (result.error) {
    const reason = result.error.reason;
    const status = /CONFLICT|STATE_CHANGED|ALREADY_EXISTS/.test(reason)
      ? 409
      : /NOT_FOUND/.test(reason)
        ? 404
        : /PERMISSION|AUTH/.test(reason)
          ? 403
          : 400;
    throw new AgentApiError(
      reason,
      status,
      status === 409
        ? "The resource changed. Read it again and reconcile before writing."
        : "The operation could not be completed.",
    );
  }
  if (result.data == null)
    throw new AgentApiError(
      "INTERNAL_ERROR",
      500,
      "The operation did not return a result. Read current state before retrying writes.",
    );
  return result.data as NonNullable<T>;
}

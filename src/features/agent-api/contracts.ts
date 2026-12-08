import { z } from "zod";
import { NullableJsonContentSchema } from "@/features/posts/schema/json-content.schema";

/** Automation credentials can operate only on the Post editor surface. */
export const AGENT_SCOPES = [
  "posts:read",
  "posts:write",
  "taxonomy:read",
  "media:write",
] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];
export const DEFAULT_AGENT_SCOPES: AgentScope[] = [
  "posts:read",
  "taxonomy:read",
];
export const ScopeSchema = z.enum(AGENT_SCOPES);
export const IdSchema = z
  .union([z.number(), z.string()])
  .pipe(
    z.coerce
      .number<string | number>()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER),
  );
export const SaveTokenSchema = z.string().min(1).max(256);
export const RequestIdSchema = z.uuid();
export const ApprovalIdSchema = z.uuid();
export const MAX_KEY_LIFETIME_DAYS = 36500;
export const KeyExpirySchema = z.union([
  z.object({ unit: z.literal("permanent") }).strict(),
  z.object({
    unit: z.enum(["days", "months", "years"]),
    value: z.number().int().min(1).max(MAX_KEY_LIFETIME_DAYS),
  }).strict().refine(
    ({ unit, value }) => value * (unit === "months" ? 30 : unit === "years" ? 365 : 1) <= MAX_KEY_LIFETIME_DAYS,
    "Connection lifetime may not exceed 36500 days",
  ),
]);
export function expiryDays(expiry: z.infer<typeof KeyExpirySchema>): number | null {
  if (expiry.unit === "permanent") return null;
  return expiry.value * (expiry.unit === "months" ? 30 : expiry.unit === "years" ? 365 : 1);
}
export const KeyInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(ScopeSchema)
      .min(1)
      .max(AGENT_SCOPES.length)
      .default(DEFAULT_AGENT_SCOPES)
      .transform((scopes) => [...new Set(scopes)]),
    lifetimeDays: z.number().int().min(1).max(90).optional(),
    expiresIn: KeyExpirySchema.optional(),
    requestId: RequestIdSchema,
  })
  .strict()
  .refine(
    (input) => input.lifetimeDays === undefined || input.expiresIn === undefined,
    "Choose lifetimeDays or expiresIn, not both",
  )
  .transform(({ expiresIn, lifetimeDays, ...input }) => ({
    ...input,
    lifetimeDays: expiresIn === undefined ? lifetimeDays ?? 30 : expiryDays(expiresIn),
  }));
export type KeyInput = z.infer<typeof KeyInputSchema>;
export const PairExchangeSchema = z
  .object({
    code: z.string().min(20).max(80),
    requestId: RequestIdSchema,
  })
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
export const PostContentJsonSchema = NullableJsonContentSchema.refine(
  (value) => JSON.stringify(value).length <= 500000,
  "Post editor content may not exceed 500000 characters",
);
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
    contentJson: PostContentJsonSchema.optional(),
    readTimeInMinutes: z.number().int().min(1).max(10000).optional(),
    publishedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    pinnedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    visibility: z.enum(["public", "private", "password"]).optional(),
    password: z.string().max(512).optional(),
    passwordChannel: z.string().max(2000).nullable().optional(),
    passwordHint: z.string().max(5000).nullable().optional(),
    tagIds: z.array(IdSchema).max(100).optional(),
    categoryId: IdSchema.nullable().optional(),
    skillId: IdSchema.nullable().optional(),
    authorId: z.string().min(1).max(128).nullable().optional(),
  })
  .strict();
function oneContentRepresentation(value: {
  contentMarkdown?: string;
  contentJson?: unknown;
}) {
  return value.contentMarkdown === undefined || value.contentJson === undefined;
}
export const PostCreateSchema = PostFieldsSchema.extend({
  status: z.literal("draft").optional(),
})
  .strict()
  .refine(
    oneContentRepresentation,
    "Choose contentMarkdown or contentJson, not both",
  );
export const PostPatchFieldsSchema = PostFieldsSchema.refine(
  oneContentRepresentation,
  "Choose contentMarkdown or contentJson, not both",
)
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "At least one field is required",
  )
  .refine(
    (value) =>
      value.pinnedAt === undefined ||
      Object.keys(value).filter(
        (key) => value[key as keyof typeof value] !== undefined,
      ).length === 1,
    "Send pinnedAt separately so its Post action authorization cannot be reused for other edits",
  );
export const TokenInputSchema = z
  .object({
    saveToken: SaveTokenSchema,
    approvalId: ApprovalIdSchema.optional(),
  })
  .strict();
export const PostUpdateSchema = TokenInputSchema.extend({
  data: PostPatchFieldsSchema,
}).strict();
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
export const SetTaxonomySchema = TaxonomyAssignmentSchema;
export const ManualRevisionSchema = TokenInputSchema;
export const PostUploadSchema = TokenInputSchema;
export const GenerateSlugSchema = z
  .object({
    title: z.string().max(300).optional(),
    excludeId: IdSchema.optional(),
  })
  .strict();
export const PreviewSummarySchema = z
  .object({
    contentMarkdown: z.string().max(500000).optional(),
    contentJson: PostContentJsonSchema.optional(),
  })
  .strict()
  .refine(
    oneContentRepresentation,
    "Choose contentMarkdown or contentJson, not both",
  )
  .refine(
    (value) =>
      value.contentMarkdown !== undefined || value.contentJson !== undefined,
    "Post content is required",
  );
export const GenerateArticleSchema = z
  .object({
    outline: z.string().min(1).max(20000),
    title: z.string().max(200).optional(),
    language: z.string().max(50).optional(),
    tone: z.string().max(50).optional(),
    targetLength: z.number().int().positive().max(20000).optional(),
  })
  .strict();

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

import { z } from "zod";
import { ArticleActionSchema, AutomationModeSchema } from "./automation";
import * as Contracts from "./contracts";

/** Only Post editor operations appear in bearer capability discovery. */
export const OPERATIONS = [
  ["GET", "/capabilities", "capabilities", null, true],
  ["GET", "/posts", "listPosts", "posts:read", true],
  ["POST", "/posts", "createPost", "posts:write", true],
  ["GET", "/posts/{id}", "readPost", "posts:read", true],
  ["PATCH", "/posts/{id}", "updatePost", "posts:write", true],
  ["DELETE", "/posts/{id}", "deletePost", "posts:write", true],
  ["POST", "/posts/{id}/actions", "postAction", "posts:write", true],
  ["GET", "/posts/{id}/revisions", "listRevisions", "posts:read", true],
  ["POST", "/posts/{id}/revisions", "createRevision", "posts:write", true],
  [
    "GET",
    "/posts/{id}/revisions/{revisionId}",
    "readRevision",
    "posts:read",
    true,
  ],
  [
    "DELETE",
    "/posts/{id}/revisions/{revisionId}",
    "deleteRevision",
    "posts:write",
    true,
  ],
  [
    "POST",
    "/posts/{id}/revisions/{revisionId}/restore",
    "restoreRevision",
    "posts:write",
    true,
  ],
  ["PUT", "/posts/{id}/taxonomy", "assignTaxonomy", "posts:write", true],
  ["GET", "/taxonomy", "listTaxonomy", "taxonomy:read", true],
  ["POST", "/posts/{id}/media", "uploadPostMedia", "media:write", true],
  ["POST", "/helpers/slug", "generateSlug", "posts:write", true],
  ["POST", "/helpers/summary", "previewSummary", "posts:write", true],
  ["POST", "/helpers/article", "generateArticle", "posts:write", true],
] as const;
const CONNECTIONS = [
  ["GET", "/connections/policy", "readPolicy"],
  ["PUT", "/connections/policy", "setPolicy"],
  ["GET", "/connections/keys", "listKeys"],
  ["POST", "/connections/keys", "mintKey"],
  ["DELETE", "/connections/keys/{id}", "revokeKey"],
  ["GET", "/connections/receipts/{requestId}", "issuanceReceipt"],
  ["POST", "/connections/receipts/{requestId}/cancel", "cancelReceipt"],
  ["POST", "/connections/pairings", "createPairing"],
  ["GET", "/connections/pairings/{id}", "readPairing"],
  ["DELETE", "/connections/pairings/{id}", "cancelPairing"],
  ["GET", "/connections/posts/{id}", "browserReadPost"],
  ["GET", "/connections/posts/{id}/revisions", "browserListRevisions"],
  ["GET", "/connections/approvals", "listApprovals"],
  ["POST", "/connections/approvals", "approvePostAction"],
  ["DELETE", "/connections/approvals/{id}", "revokeApproval"],
] as const;
const numericId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.iso.datetime().nullable();
const keyId = z.string().regex(/^[a-f0-9]{24}$/);
const policy = z
  .object({
    mode: AutomationModeSchema,
    generation: z.number().int().nonnegative(),
  })
  .strict();
const binding = policy.nullable();
const approvalBase = z.object({
  keyId,
  postId: numericId,
  saveToken: Contracts.SaveTokenSchema,
});
const approvalInput = z.union([
  approvalBase
    .extend({
      action: ArticleActionSchema.exclude(["restore", "revision-delete"]),
    })
    .strict(),
  approvalBase
    .extend({
      action: z.enum(["restore", "revision-delete"]),
      revisionId: numericId,
    })
    .strict(),
]);
const inputs: Record<string, z.ZodType> = {
  listPosts: Contracts.PostListSchema,
  createPost: Contracts.PostCreateSchema,
  updatePost: Contracts.PostUpdateSchema,
  deletePost: Contracts.TokenInputSchema,
  postAction: Contracts.PostActionSchema,
  createRevision: Contracts.ManualRevisionSchema,
  deleteRevision: Contracts.TokenInputSchema,
  restoreRevision: Contracts.TokenInputSchema,
  assignTaxonomy: Contracts.TaxonomyAssignmentSchema,
  generateSlug: Contracts.GenerateSlugSchema,
  previewSummary: Contracts.PreviewSummarySchema,
  generateArticle: Contracts.GenerateArticleSchema,
  mintKey: Contracts.KeyInputSchema,
  createPairing: Contracts.KeyInputSchema,
  pairingStatus: Contracts.PairExchangeSchema,
  exchangePairing: Contracts.PairExchangeSchema,
  setPolicy: z
    .object({
      mode: AutomationModeSchema,
      expectedGeneration: z.number().int().nonnegative(),
    })
    .strict(),
  approvePostAction: approvalInput,
};
const tag = z.object({ id: numericId, name: z.string() }).strict();
const post = z
  .object({
    id: numericId,
    title: z.string(),
    summary: z.string().nullable(),
    slug: z.string(),
    status: z.enum(["draft", "published"]),
    visibility: z.string(),
    readTimeInMinutes: z.number(),
    createdAt: date,
    updatedAt: date,
    publishedAt: date,
    pinnedAt: date,
    saveToken: Contracts.SaveTokenSchema,
    tags: z.array(tag),
    categoryId: numericId.nullable(),
    skillId: numericId.nullable(),
    authorId: z.string().nullable(),
    author: z.string().nullable(),
    passwordChannel: z.string().nullable(),
    passwordHint: z.string().nullable(),
    hasPassword: z.boolean().optional(),
    contentJson: Contracts.PostContentJsonSchema.optional(),
    contentMarkdown: z.string().optional(),
    isSynced: z.boolean().optional(),
    hasPublicCache: z.boolean().optional(),
  })
  .strict();
const media = z
  .object({
    id: numericId,
    key: z.string(),
    url: z.string(),
    fileName: z.string(),
    mimeType: z.string(),
    sizeInBytes: z.number(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    createdAt: date,
  })
  .strict();
const key = z
  .object({
    id: keyId,
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(Contracts.ScopeSchema),
    createdAt: z.number(),
    expiresAt: z.number().nullable(),
    revokedAt: z.number().nullable(),
    lastUsedAt: z.number().nullable(),
  })
  .strict();
const pairing = z
  .object({
    id: z.uuid(),
    name: z.string(),
    scopes: z.array(Contracts.ScopeSchema),
    lifetimeDays: z.number().int().min(1).max(Contracts.MAX_KEY_LIFETIME_DAYS).nullable(),
    state: z.enum([
      "pending",
      "claiming",
      "issued",
      "cancelled",
      "failed",
      "expired",
    ]),
    createdAt: z.number(),
    expiresAt: z.number(),
    claimedAt: z.number().nullable(),
    keyId: z.string().nullable(),
  })
  .strict();
const revision = z
  .object({
    id: numericId,
    postId: numericId,
    title: z.string(),
    summary: z.string().nullable(),
    reason: z.string(),
    restoredFromRevisionId: numericId.nullable(),
    createdAt: date,
  })
  .strict();
const snapshot = z
  .object({
    title: z.string(),
    summary: z.string().nullable(),
    slug: z.string(),
    status: z.enum(["draft", "published"]),
    publishedAt: date,
    readTimeInMinutes: z.number(),
    tagIds: z.array(numericId),
    categoryId: numericId.nullable(),
    contentJson: Contracts.PostContentJsonSchema,
    contentMarkdown: z.string(),
  })
  .strict();
const readRevision = z
  .object({
    id: numericId,
    postId: numericId,
    reason: z.string(),
    createdAt: date,
    snapshot,
  })
  .strict();
const approval = z
  .object({
    id: z.uuid(),
    ownerId: z.string(),
    keyId,
    keyName: z.string().nullable(),
    keyPrefix: z.string().nullable(),
    mode: z.enum(["api", "mcp", "skill"]),
    generation: z.number().int().nonnegative(),
    postId: numericId,
    postTitle: z.string().nullable(),
    action: ArticleActionSchema,
    revisionId: numericId.nullable(),
    saveToken: Contracts.SaveTokenSchema,
    createdAt: z.number(),
    expiresAt: z.number(),
    consumedAt: z.number().nullable(),
    revokedAt: z.number().nullable(),
  })
  .strict();
const revoked = z.object({ id: z.string(), revoked: z.literal(true) }).strict();
const schemas: Record<string, z.ZodType> = {
  Post: post,
  Media: media,
  Key: key,
  Pairing: pairing,
  Approval: approval,
  Policy: policy,
  Error: z
    .object({
      ok: z.literal(false),
      error: z
        .object({
          code: z.string(),
          message: z.string(),
          details: z.record(z.string(), z.unknown()).optional(),
        })
        .strict(),
    })
    .strict(),
  capabilities: z
    .object({
      version: z.literal("1"),
      authType: z.enum(["key", "browser"]),
      scopes: z.array(Contracts.ScopeSchema),
      ownership: z.literal("all"),
      mode: z.enum(["api", "mcp", "skill"]).optional(),
      generation: z.number().optional(),
      operations: z.array(
        z
          .object({
            method: z.string(),
            path: z.string(),
            operationId: z.string(),
            available: z.boolean(),
          })
          .strict(),
      ),
      globalConfig: z.literal(false),
      users: z.literal(false),
      categoryMutations: z.literal(false),
      mintKeys: z.literal(false),
      createPairing: z.literal(false),
      saveTokenRequired: z.literal(true),
      historicalApprovalRequired: z.literal(true),
      batchWrites: z.literal(false),
    })
    .strict(),
  listPosts: z
    .object({
      items: z.array(post),
      total: z.number(),
      offset: z.number(),
      limit: z.number(),
    })
    .strict(),
  createPost: post,
  readPost: post,
  updatePost: post,
  postAction: post,
  restoreRevision: post,
  assignTaxonomy: post,
  deletePost: z
    .object({
      success: z.literal(true),
      id: numericId,
      saveToken: Contracts.SaveTokenSchema,
    })
    .strict(),
  listRevisions: z.array(revision),
  readRevision,
  createRevision: readRevision
    .extend({ saveToken: Contracts.SaveTokenSchema })
    .strict(),
  deleteRevision: z
    .object({
      deletedIds: z.array(numericId),
      deletedCount: z.number(),
      saveToken: Contracts.SaveTokenSchema,
    })
    .strict(),
  listTaxonomy: z
    .object({ tags: z.array(tag), categories: z.array(tag) })
    .strict(),
  uploadPostMedia: media
    .extend({ saveToken: Contracts.SaveTokenSchema })
    .strict(),
  generateSlug: z.object({ slug: z.string() }).strict(),
  previewSummary: z.object({ summary: z.string() }).strict(),
  generateArticle: z
    .object({ markdown: z.string(), content: Contracts.PostContentJsonSchema })
    .strict(),
  readPolicy: policy,
  setPolicy: policy,
  listKeys: z.array(key.extend({ binding }).strict()),
  mintKey: z.object({ key, token: z.string(), binding: policy }).strict(),
  revokeKey: revoked,
  issuanceReceipt: z.union([
    z.object({ state: z.literal("not_found") }).strict(),
    z.object({ state: z.literal("cancelled") }).strict(),
    z.object({ state: z.literal("issued"), key }).strict(),
    z.object({ state: pairing.shape.state, pairing }).strict(),
  ]),
  cancelReceipt: z
    .object({ state: z.literal("cancelled"), requestId: z.uuid() })
    .strict(),
  createPairing: z
    .object({ pairing, code: z.string(), binding: policy })
    .strict(),
  readPairing: pairing.extend({ binding }).strict(),
  cancelPairing: pairing,
  pairingStatus: pairing.extend({ requestMatches: z.boolean() }).strict(),
  exchangePairing: z
    .object({ key, token: z.string(), pairingId: z.uuid(), binding: policy })
    .strict(),
  browserReadPost: post,
  browserListRevisions: z.array(revision),
  listApprovals: z.array(approval),
  approvePostAction: approval,
  revokeApproval: revoked,
};
function jsonSchema(schema: z.ZodType) {
  const { $schema: _dialect, ...result } = z.toJSONSchema(schema, {
    io: "input",
  });
  return result;
}
const reference = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const responseHeaders = {
  "Cache-Control": { schema: { type: "string", const: "private, no-store" } },
  "Cloudflare-CDN-Cache-Control": {
    schema: { type: "string", const: "private, no-store" },
  },
};
export function agentSpec() {
  const paths: Record<string, Record<string, unknown>> = {};
  const add = (
    method: string,
    path: string,
    operationId: string,
    security: Record<string, string[]>[],
    scope?: string | null,
    browserOnly = false,
  ) => {
    const input = inputs[operationId];
    const inputSchema = input ? jsonSchema(input) : undefined;
    const parameters: {
      name: string;
      in: string;
      required: boolean;
      schema: unknown;
    }[] = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => ({
      name: match[1],
      in: "path",
      required: true,
      schema:
        !path.startsWith("/connections/") ||
        path.startsWith("/connections/posts/")
          ? { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
          : path.includes("/keys/")
            ? { type: "string", pattern: "^[a-f0-9]{24}$" }
            : { type: "string", format: "uuid" },
    }));
    if (method === "GET" && inputSchema)
      parameters.push(
        ...Object.entries(inputSchema.properties ?? {}).map(
          ([name, value]) => ({
            name,
            in: "query",
            required: (inputSchema.required ?? []).includes(name),
            schema: value,
          }),
        ),
      );
    const created = [
      "createPost",
      "createRevision",
      "uploadPostMedia",
      "mintKey",
      "createPairing",
      "exchangePairing",
      "approvePostAction",
    ].includes(operationId);
    const responseSchema =
      operationId === "spec"
        ? {
            type: "object",
            required: ["openapi", "info", "paths", "components"],
            properties: {
              openapi: { const: "3.1.0" },
              info: { type: "object" },
              paths: { type: "object" },
              components: { type: "object" },
            },
            additionalProperties: true,
          }
        : reference(operationId);
    const responses: Record<string, unknown> = {
      [created ? "201" : "200"]: {
        description:
          "Whitelisted result. Credentials are returned only once at issuance.",
        headers: responseHeaders,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["ok", "data"],
              additionalProperties: false,
              properties: { ok: { const: true }, data: responseSchema },
            },
          },
        },
      },
    };
    for (const [status, description] of Object.entries({
      400: "Invalid, unknown or malformed fields",
      401: "Invalid, expired, revoked or ineligible authentication",
      403: "Missing scope, current super-administrator, active mode or exact Post action approval",
      404: "Unknown Post, revision or connection",
      409: "State conflict; read current state and reconcile",
      413: "Body or image too large",
      415: "Unsupported body or media type",
      429: "Rate limited; observe Retry-After",
      500: "Operation failed; reconcile writes before retrying",
      503: "Unknown issuance receipt; inspect status before recovery",
    }))
      responses[status] = {
        description,
        headers: {
          ...responseHeaders,
          ...(status === "429"
            ? {
                "Retry-After": {
                  schema: { type: "integer", minimum: 1 },
                  description: "Delay in seconds",
                },
              }
            : {}),
        },
        content: { "application/json": { schema: reference("Error") } },
      };
    const requestBody =
      operationId === "uploadPostMedia"
        ? {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["image", "saveToken"],
                  properties: {
                    image: {
                      type: "string",
                      format: "binary",
                      description: "One JPEG, PNG, GIF or WebP; at most 10 MiB",
                    },
                    saveToken: jsonSchema(Contracts.SaveTokenSchema),
                    approvalId: jsonSchema(Contracts.ApprovalIdSchema),
                  },
                },
              },
            },
          }
        : inputSchema && method !== "GET"
          ? {
              required: true,
              content: { "application/json": { schema: inputSchema } },
            }
          : undefined;
    const writeAction = (
      {
        updatePost: "update-or-pin",
        deletePost: "delete",
        postAction: "publish-or-unpublish-or-sync",
        createRevision: "backup",
        deleteRevision: "revision-delete",
        restoreRevision: "restore",
        assignTaxonomy: "update",
        uploadPostMedia: "upload",
      } as Record<string, string>
    )[operationId];
    (paths[path] ??= {})[method.toLowerCase()] = {
      operationId,
      security,
      "x-required-scopes": scope
        ? operationId === "uploadPostMedia"
          ? [scope, "posts:write"]
          : [scope]
        : [],
      "x-super-admin": true,
      "x-browser-only": browserOnly,
      ...(writeAction
        ? {
            "x-post-action": writeAction,
            "x-save-token-required": true,
            "x-historical-approval-required": true,
          }
        : {}),
      ...(browserOnly
        ? {
            description:
              "Signed-in browser control plane; bearer Authorization headers are rejected. Creation/policy/approval require the current super-administrator. Owners retain connection recovery/revocation after demotion.",
          }
        : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses,
    };
  };
  add("GET", "/spec", "spec", []);
  for (const [method, path, operationId, scope] of OPERATIONS)
    add(method, path, operationId, [{ agentKey: [] }], scope);
  for (const [method, path, operationId] of CONNECTIONS)
    add(method, path, operationId, [{ browserSession: [] }], null, true);
  add("POST", "/pairing/status", "pairingStatus", []);
  add("POST", "/pairing/exchange", "exchangePairing", []);
  return {
    openapi: "3.1.0",
    info: {
      title: "Post Automation HTTP API",
      version: "1.1.0",
      description:
        "Super-administrator Post editor only. Off/API/MCP/Skill are mutually exclusive. Immutable mode/generation bindings invalidate older keys, pairings and approvals. All Post writes require Save Tokens; protected Post actions additionally require one browser approval bound to the exact Post, action, key, generation, token and revision when applicable. Created Posts begin as drafts. No batch writes. Read and reconcile before retrying unknown outcomes. All responses are no-store.",
    },
    servers: [{ url: "/api/v1" }],
    components: {
      securitySchemes: {
        agentKey: {
          type: "http",
          scheme: "bearer",
          description:
            "One-time, mode-bound Post automation key issued by the super-administrator browser.",
        },
        browserSession: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
          description:
            "Browser control plane only. Mutations require same-origin Origin; supplied bearer headers are rejected.",
        },
      },
      schemas: Object.fromEntries(
        Object.entries(schemas).map(([name, schema]) => [
          name,
          jsonSchema(schema),
        ]),
      ),
    },
    paths,
    unsupported: {
      globalConfig: false,
      users: false,
      categoryMutations: false,
      tagMutations: false,
      moments: false,
      comments: false,
      analytics: false,
      globalMedia: false,
      batchWrites: false,
    },
  };
}

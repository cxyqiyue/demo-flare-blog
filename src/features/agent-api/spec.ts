import { z } from "zod";
import { DashboardResponseSchema } from "@/features/dashboard/dashboard.schema";
import * as Contracts from "./contracts";

/** Only content operations are key capabilities; browser credential management is separate. */
export const OPERATIONS = [
  ["GET", "/capabilities", "capabilities", null, false],
  ["GET", "/posts", "listPosts", "posts:read", false],
  ["POST", "/posts", "createPost", "posts:write", false],
  ["GET", "/posts/{id}", "readPost", "posts:read", false],
  ["PATCH", "/posts/{id}", "updatePost", "posts:write", false],
  ["DELETE", "/posts/{id}", "deletePost", "posts:write", false],
  ["POST", "/posts/{id}/actions", "postAction", "posts:write", false],
  ["GET", "/posts/{id}/revisions", "listRevisions", "posts:read", false],
  [
    "GET",
    "/posts/{id}/revisions/{revisionId}",
    "readRevision",
    "posts:read",
    false,
  ],
  [
    "POST",
    "/posts/{id}/revisions/{revisionId}/restore",
    "restoreRevision",
    "posts:write",
    false,
  ],
  ["PUT", "/posts/{id}/taxonomy", "assignTaxonomy", "taxonomy:write", false],
  ["GET", "/taxonomy", "listTaxonomy", "taxonomy:read", false],
  ["POST", "/taxonomy/tags", "createTag", "taxonomy:write", true],
  ["PATCH", "/taxonomy/tags/{id}", "updateTag", "taxonomy:write", true],
  ["DELETE", "/taxonomy/tags/{id}", "deleteTag", "taxonomy:write", true],
  ["GET", "/moments", "listMoments", "moments:read", false],
  ["POST", "/moments", "createMoment", "moments:write", false],
  ["GET", "/moments/{id}", "readMoment", "moments:read", false],
  ["PATCH", "/moments/{id}", "updateMoment", "moments:write", false],
  ["DELETE", "/moments/{id}", "deleteMoment", "moments:write", false],
  ["GET", "/comments", "listComments", "comments:read", false],
  ["POST", "/comments", "createComment", "comments:write", false],
  ["PATCH", "/comments/{id}", "moderateComment", "comments:write", true],
  ["DELETE", "/comments/{id}", "deleteComment", "comments:write", false],
  ["GET", "/media", "listMedia", "media:read", false],
  ["POST", "/media", "uploadMedia", "media:write", false],
  ["POST", "/media/delete", "deleteMedia", "media:write", true],
  ["GET", "/analytics", "analytics", "analytics:read", false],
] as const;
const CONNECTIONS = [
  ["GET", "/connections/keys", "listKeys"],
  ["POST", "/connections/keys", "mintKey"],
  ["DELETE", "/connections/keys/{id}", "revokeKey"],
  ["GET", "/connections/receipts/{requestId}", "issuanceReceipt"],
  ["POST", "/connections/receipts/{requestId}/cancel", "cancelReceipt"],
  ["POST", "/connections/pairings", "createPairing"],
  ["GET", "/connections/pairings/{id}", "readPairing"],
  ["DELETE", "/connections/pairings/{id}", "cancelPairing"],
] as const;
const inputs: Record<string, z.ZodType> = {
  listPosts: Contracts.PostListSchema,
  createPost: Contracts.PostCreateSchema,
  updatePost: Contracts.PostUpdateSchema,
  deletePost: Contracts.TokenInputSchema,
  postAction: Contracts.PostActionSchema,
  restoreRevision: Contracts.TokenInputSchema,
  assignTaxonomy: Contracts.TaxonomyAssignmentSchema,
  createTag: Contracts.TagInputSchema,
  updateTag: Contracts.TagInputSchema,
  listMoments: Contracts.PageSchema,
  createMoment: Contracts.MomentFieldsSchema,
  updateMoment: Contracts.MomentUpdateSchema,
  deleteMoment: Contracts.TokenInputSchema,
  listComments: Contracts.CommentListSchema,
  createComment: Contracts.CommentCreateSchema,
  moderateComment: Contracts.CommentModerateSchema,
  listMedia: Contracts.MediaListSchema,
  deleteMedia: z.object({ key: z.string().min(1).max(1000) }).strict(),
  mintKey: Contracts.KeyInputSchema,
  createPairing: Contracts.KeyInputSchema,
  pairingStatus: Contracts.PairExchangeSchema,
  exchangePairing: Contracts.PairExchangeSchema,
};
const date = z.iso.datetime().nullable();
const numericId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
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
    saveToken: Contracts.SaveTokenSchema,
    tags: z.array(tag),
    categoryId: numericId.nullable(),
    contentMarkdown: z.string().optional(),
    isSynced: z.boolean().optional(),
    hasPublicCache: z.boolean().optional(),
  })
  .strict();
const moment = z
  .object({
    id: numericId,
    contentMarkdown: z.string(),
    images: z.array(z.string()),
    videoUrl: z.string().nullable(),
    createdAt: date,
    updatedAt: date,
    saveToken: Contracts.SaveTokenSchema,
  })
  .strict();
const comment = z
  .object({
    id: numericId,
    postId: numericId.nullable(),
    momentId: numericId.nullable(),
    contentMarkdown: z.string(),
    status: z.string(),
    rootId: numericId.nullable(),
    replyToCommentId: numericId.nullable(),
    createdAt: date,
    updatedAt: date,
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
    id: z.string().regex(/^[a-f0-9]{24}$/),
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(Contracts.ScopeSchema),
    createdAt: z.number(),
    expiresAt: z.number(),
    revokedAt: z.number().nullable(),
    lastUsedAt: z.number().nullable(),
  })
  .strict();
const pairing = z
  .object({
    id: z.uuid(),
    name: z.string(),
    scopes: z.array(Contracts.ScopeSchema),
    lifetimeDays: z.number().int().min(1).max(90),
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
const deleted = z.object({ success: z.boolean() }).strict();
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
    contentMarkdown: z.string(),
  })
  .strict();
const operation = z
  .object({
    method: z.string(),
    path: z.string(),
    operationId: z.string(),
    available: z.boolean(),
  })
  .strict();
const schemas: Record<string, z.ZodType> = {
  Post: post,
  Moment: moment,
  Comment: comment,
  Media: media,
  Key: key,
  Pairing: pairing,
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
      ownership: z.enum(["own", "all"]),
      operations: z.array(operation),
      globalConfig: z.literal(false),
      users: z.literal(false),
      categoryMutations: z.literal(false),
      mintKeys: z.literal(false),
      createPairing: z.literal(false),
      saveTokenRequired: z.literal(true),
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
  deletePost: deleted,
  postAction: post,
  restoreRevision: post,
  assignTaxonomy: post,
  listRevisions: z.array(revision),
  readRevision: z
    .object({
      id: numericId,
      postId: numericId,
      reason: z.string(),
      createdAt: date,
      snapshot,
    })
    .strict(),
  listTaxonomy: z
    .object({ tags: z.array(tag), categories: z.array(tag) })
    .strict(),
  createTag: tag,
  updateTag: tag,
  deleteTag: deleted,
  listMoments: z
    .object({
      items: z.array(moment),
      hasNextPage: z.boolean(),
      offset: z.number(),
      limit: z.number(),
    })
    .strict(),
  createMoment: moment,
  readMoment: moment,
  updateMoment: moment,
  deleteMoment: deleted,
  listComments: z
    .object({ items: z.array(comment), total: z.number() })
    .strict(),
  createComment: comment,
  moderateComment: comment,
  deleteComment: deleted,
  listMedia: z
    .object({ items: z.array(media), nextCursor: z.number().nullable() })
    .strict(),
  uploadMedia: media,
  deleteMedia: deleted,
  analytics: z
    .object({
      stats: z
        .object({
          pendingComments: z.number(),
          publishedPosts: z.number(),
          drafts: z.number(),
        })
        .strict(),
      trafficByRange: DashboardResponseSchema.shape.trafficByRange,
    })
    .strict(),
  listKeys: z.array(key),
  mintKey: z.object({ key, token: z.string() }).strict(),
  revokeKey: z.object({ id: z.string(), revoked: z.literal(true) }).strict(),
  issuanceReceipt: z.union([
    z.object({ state: z.literal("not_found") }).strict(),
    z.object({ state: z.literal("cancelled") }).strict(),
    z.object({ state: z.literal("issued"), key }).strict(),
    z.object({ state: pairing.shape.state, pairing }).strict(),
  ]),
  cancelReceipt: z
    .object({ state: z.literal("cancelled"), requestId: z.uuid() })
    .strict(),
  createPairing: z.object({ pairing, code: z.string() }).strict(),
  readPairing: pairing,
  cancelPairing: pairing,
  pairingStatus: pairing.extend({ requestMatches: z.boolean() }).strict(),
  exchangePairing: z
    .object({ key, token: z.string(), pairingId: z.uuid() })
    .strict(),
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
    superAdmin = false,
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
      schema: path.startsWith("/connections/")
        ? match[1] === "id" && path.includes("/keys/")
          ? { type: "string", pattern: "^[a-f0-9]{24}$" }
          : { type: "string", format: "uuid" }
        : { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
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
      "createMoment",
      "createComment",
      "createTag",
      "uploadMedia",
      "mintKey",
      "createPairing",
      "exchangePairing",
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
          "Whitelisted result; credentials appear only in the first issuance response.",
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
      403: "Missing scope, live role, owner or same-origin access",
      404: "Unknown or outside owner scope",
      409: "Save or issuance conflict: read current state and reconcile",
      413: "Body or image too large",
      415: "Unsupported body or media type",
      429: "Rate limited; observe Retry-After",
      500: "Operation failed; reconcile writes before retrying",
      503: "Unknown issuance receipt; query receipt or pairing status before recovery",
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
      operationId === "uploadMedia"
        ? {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["image"],
                  properties: {
                    image: {
                      type: "string",
                      format: "binary",
                      description:
                        "One JPEG, PNG, GIF or WebP file, at most 10 MiB",
                    },
                    folder: {
                      type: "string",
                      maxLength: 500,
                      description:
                        "Optional managed media folder, no traversal",
                    },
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
    (paths[path] ??= {})[method.toLowerCase()] = {
      operationId,
      security,
      "x-required-scopes": scope
        ? operationId === "assignTaxonomy"
          ? [scope, "posts:write"]
          : [scope]
        : [],
      "x-super-admin": superAdmin,
      "x-browser-only": browserOnly,
      ...(browserOnly && method !== "GET"
        ? {
            description:
              "Signed-in same-origin browser request; Authorization headers are rejected. Live administrator required for creation; owners retain read/revoke/cancel after demotion.",
          }
        : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses,
    };
  };
  add("GET", "/spec", "spec", []);
  for (const [method, path, operationId, scope, superAdmin] of OPERATIONS)
    add(
      method,
      path,
      operationId,
      [{ agentKey: [] }, { browserSession: [] }],
      scope,
      superAdmin,
    );
  for (const [method, path, operationId] of CONNECTIONS)
    add(method, path, operationId, [{ browserSession: [] }], null, false, true);
  add("POST", "/pairing/status", "pairingStatus", []);
  add("POST", "/pairing/exchange", "exchangePairing", []);
  return {
    openapi: "3.1.0",
    info: {
      title: "Blog Agent HTTP API",
      version: "1.0.0",
      description:
        "Scope intersected with live role, ban state, and object ownership. Authorization is authoritative: cookies never elevate a supplied key. Read before write; all existing-content writes require saveToken. Saving a Post does not publish it. Never blindly retry writes after a timeout. Markdown preserves literal escapes and real newlines. Pair codes are 160 random bits, valid ten minutes; keys default to thirty days, max ninety, max ten active per owner. All responses are no-store. Existing MCP remains available.",
    },
    servers: [{ url: "/api/v1" }],
    components: {
      securitySchemes: {
        agentKey: {
          type: "http",
          scheme: "bearer",
          description:
            "One-time Agent API key from the signed-in Connections UI.",
        },
        browserSession: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
          description:
            "Current Better Auth browser session (secure deployments use the __Secure- prefix). Mutations require same-origin Origin.",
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
    },
  };
}

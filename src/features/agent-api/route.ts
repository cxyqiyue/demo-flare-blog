import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import * as Comments from "@/features/comments/comments.service";
import * as Media from "@/features/media/service/media.service";
import * as Moments from "@/features/moments/moments.service";
import * as Posts from "@/features/posts/services/posts.service";
import * as Tags from "@/features/tags/tags.service";
import { isSuperAdmin } from "@/lib/auth/access";
import { baseMiddleware } from "@/lib/hono/middlewares";
import * as Adapters from "./adapters";
import {
  AgentApiError,
  type AgentScope,
  CommentCreateSchema,
  CommentListSchema,
  CommentModerateSchema,
  IdSchema,
  KeyInputSchema,
  MediaListSchema,
  MomentFieldsSchema,
  MomentUpdateSchema,
  PageSchema,
  PairExchangeSchema,
  PostActionSchema,
  PostCreateSchema,
  PostListSchema,
  PostUpdateSchema,
  RequestIdSchema,
  TagInputSchema,
  TaxonomyAssignmentSchema,
  TokenInputSchema,
  unwrapResult,
} from "./contracts";
import { commentDto, mediaDto } from "./dto";
import { AGENT_NO_STORE_HEADERS } from "./headers";
import {
  type AgentContext,
  type AgentHonoEnv,
  browserSession,
  connectionStore,
  keyPrincipal,
  rateLimit,
  requireScope,
  resolvePrincipal,
  serviceContext,
} from "./security";
import { agentSpec, OPERATIONS } from "./spec";
import { pairDto } from "./store";

const route = new Hono<AgentHonoEnv>();
route.use("*", async (c, next) => {
  for (const [name, value] of Object.entries(AGENT_NO_STORE_HEADERS))
    c.header(name, value);
  await next();
  for (const [name, value] of Object.entries(AGENT_NO_STORE_HEADERS))
    c.res.headers.set(name, value);
});
route.onError((error, c) => {
  // Never log request headers, body, query text, raw DB errors, or credentials.
  const known =
    error instanceof AgentApiError
      ? error
      : error instanceof HTTPException && error.status === 400
        ? new AgentApiError("VALIDATION_ERROR", 400, "Malformed request body.")
        : new AgentApiError(
            "INTERNAL_ERROR",
            500,
            "The operation failed. For writes, read current state before retrying.",
          );
  for (const [name, value] of Object.entries(AGENT_NO_STORE_HEADERS))
    c.header(name, value);
  return c.json(
    {
      ok: false,
      error: {
        code: known.code,
        message: known.message,
        ...(known.details ? { details: known.details } : {}),
      },
    },
    known.status,
  );
});
route.use(
  "*",
  bodyLimit({
    maxSize: 11 * 1024 * 1024,
    onError: () => {
      throw new AgentApiError(
        "BODY_TOO_LARGE",
        413,
        "The request body is too large.",
      );
    },
  }),
);
route.use("*", baseMiddleware);
function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "Invalid or unknown request fields.",
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          code: issue.code,
        })),
      },
    );
  return parsed.data;
}
const body = <T extends z.ZodType>(schema: T) =>
  zValidator("json", schema, (result) => {
    if (!result.success)
      throw new AgentApiError(
        "VALIDATION_ERROR",
        400,
        "Invalid or unknown request fields.",
        {
          issues: result.error.issues.map((issue) => ({
            path: issue.path.join("."),
            code: issue.code,
          })),
        },
      );
  });
const id = (c: AgentContext, name = "id") => parse(IdSchema, c.req.param(name));
const success = (c: AgentContext, data: unknown, status: 200 | 201 = 200) =>
  c.json({ ok: true, data }, status);
const guard = (scope?: AgentScope, superAdmin = false) =>
  createMiddleware<AgentHonoEnv>(async (c, next) => {
    await rateLimit(c, "authentication");
    const principal = await resolvePrincipal(c);
    if (scope) requireScope(principal, scope, c.env, superAdmin);
    await rateLimit(c, scope ?? "capabilities", principal);
    c.set("agent", principal);
    await next();
    if (principal.keyId && c.res.status < 400)
      c.executionCtx.waitUntil(
        connectionStore(c.env)
          .touch(principal.keyId)
          .catch(() => {}),
      );
  });

route.get("/spec", async (c) => {
  await rateLimit(c, "discovery");
  return success(c, agentSpec());
});
route.get("/capabilities", guard(), (c) => {
  const principal = c.get("agent");
  const superAdmin = isSuperAdmin(principal.session.user, c.env);
  return success(c, {
    version: "1",
    authType: principal.authType,
    scopes: principal.scopes,
    ownership: superAdmin ? "all" : "own",
    operations: OPERATIONS.map(
      ([method, path, operationId, scope, requiresSuper]) => ({
        method,
        path,
        operationId,
        available:
          (!scope || principal.scopes.includes(scope)) &&
          (operationId !== "assignTaxonomy" ||
            principal.scopes.includes("posts:write")) &&
          (!requiresSuper || superAdmin),
      }),
    ),
    globalConfig: false,
    users: false,
    categoryMutations: false,
    mintKeys: false,
    createPairing: false,
    saveTokenRequired: true,
  });
});

route.use("/connections/*", async (c, next) => {
  await rateLimit(c, "connections:authentication");
  return next();
});
route.get("/connections/keys", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:read", { session, keyId: null });
  return success(c, await connectionStore(c.env).listKeys(session.user.id));
});
route.post(
  "/connections/keys",
  async (c, next) => {
    const session = await browserSession(c, true);
    await rateLimit(c, "connections:mint", { session, keyId: null });
    return next();
  },
  body(KeyInputSchema),
  async (c) => {
    const session = await browserSession(c, true);
    return success(
      c,
      await connectionStore(c.env).mint(session.user.id, c.req.valid("json")),
      201,
    );
  },
);
route.delete("/connections/keys/:id", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:revoke", { session, keyId: null });
  return success(
    c,
    await connectionStore(c.env).revoke(
      session.user.id,
      parse(z.string().regex(/^[a-f0-9]{24}$/), c.req.param("id")),
    ),
  );
});
route.get("/connections/receipts/:requestId", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:read", { session, keyId: null });
  return success(
    c,
    await connectionStore(c.env).receipt(
      session.user.id,
      parse(RequestIdSchema, c.req.param("requestId")),
    ),
  );
});
route.post("/connections/receipts/:requestId/cancel", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:cancel", { session, keyId: null });
  return success(
    c,
    await connectionStore(c.env).cancelReceipt(
      session.user.id,
      parse(RequestIdSchema, c.req.param("requestId")),
    ),
  );
});
route.post(
  "/connections/pairings",
  async (c, next) => {
    const session = await browserSession(c, true);
    await rateLimit(c, "connections:pair", { session, keyId: null });
    return next();
  },
  body(KeyInputSchema),
  async (c) => {
    const session = await browserSession(c, true);
    return success(
      c,
      await connectionStore(c.env).createPairing(
        session.user.id,
        c.req.valid("json"),
      ),
      201,
    );
  },
);
route.get("/connections/pairings/:id", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:read", { session, keyId: null });
  const row = await connectionStore(c.env).getPairing(
    session.user.id,
    parse(RequestIdSchema, c.req.param("id")),
  );
  if (!row)
    throw new AgentApiError("PAIRING_NOT_FOUND", 404, "Pairing not found.");
  return success(c, pairDto(row));
});
route.delete("/connections/pairings/:id", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:cancel", { session, keyId: null });
  return success(
    c,
    await connectionStore(c.env).cancelPairing(
      session.user.id,
      parse(RequestIdSchema, c.req.param("id")),
    ),
  );
});
const anonymousPair = createMiddleware<AgentHonoEnv>(async (c, next) => {
  if (c.req.raw.headers.has("authorization"))
    throw new AgentApiError(
      "BROWSER_SESSION_REQUIRED",
      403,
      "Keys cannot initiate or exchange pairings.",
    );
  await rateLimit(c, "pairing:exchange");
  return next();
});
route.post(
  "/pairing/status",
  anonymousPair,
  body(PairExchangeSchema),
  async (c) => {
    const input = c.req.valid("json");
    return success(
      c,
      await connectionStore(c.env).exchangeStatus(input.code, input.requestId),
    );
  },
);
route.post(
  "/pairing/exchange",
  anonymousPair,
  body(PairExchangeSchema),
  async (c) => {
    const input = c.req.valid("json");
    const store = connectionStore(c.env);
    const result = await store.exchange(input.code, input.requestId);
    // Re-read live actor after issuance; a downgrade/ban compensates without returning the token.
    if (!(await keyPrincipal(c.get("db"), c.env, result.token))) {
      const key = await store.findKey(result.key.id);
      if (key)
        await store.compensateExchange(key.owner_id, result.pairingId, key.id);
      throw new AgentApiError(
        "PAIRING_UNAVAILABLE",
        409,
        "Account permission changed. The new connection was revoked.",
      );
    }
    return success(c, result, 201);
  },
);

route.get("/posts", guard("posts:read"), async (c) =>
  success(
    c,
    await Adapters.listPosts(
      serviceContext(c),
      parse(PostListSchema, c.req.query()),
    ),
  ),
);
route.post("/posts", guard("posts:write"), body(PostCreateSchema), async (c) =>
  success(
    c,
    await Adapters.createPost(serviceContext(c), c.req.valid("json")),
    201,
  ),
);
route.get("/posts/:id", guard("posts:read"), async (c) =>
  success(c, await Adapters.readPost(serviceContext(c), id(c))),
);
route.patch(
  "/posts/:id",
  guard("posts:write"),
  body(PostUpdateSchema),
  async (c) =>
    success(
      c,
      await Adapters.updatePost(serviceContext(c), id(c), c.req.valid("json")),
    ),
);
route.delete(
  "/posts/:id",
  guard("posts:write"),
  body(TokenInputSchema),
  async (c) =>
    success(
      c,
      unwrapResult(
        await Posts.deletePost(serviceContext(c), {
          id: id(c),
          ...c.req.valid("json"),
        }),
      ),
    ),
);
route.post(
  "/posts/:id/actions",
  guard("posts:write"),
  body(PostActionSchema),
  async (c) =>
    success(
      c,
      await Adapters.postAction(serviceContext(c), id(c), c.req.valid("json")),
    ),
);
route.get("/posts/:id/revisions", guard("posts:read"), async (c) =>
  success(c, await Adapters.listRevisions(serviceContext(c), id(c))),
);
route.get("/posts/:id/revisions/:revisionId", guard("posts:read"), async (c) =>
  success(
    c,
    await Adapters.readRevision(serviceContext(c), id(c), id(c, "revisionId")),
  ),
);
route.post(
  "/posts/:id/revisions/:revisionId/restore",
  guard("posts:write"),
  body(TokenInputSchema),
  async (c) =>
    success(
      c,
      await Adapters.restoreRevision(
        serviceContext(c),
        id(c),
        id(c, "revisionId"),
        c.req.valid("json").saveToken,
      ),
    ),
);
route.put(
  "/posts/:id/taxonomy",
  guard("taxonomy:write"),
  body(TaxonomyAssignmentSchema),
  async (c) => {
    requireScope(c.get("agent"), "posts:write", c.env);
    const { saveToken, ...data } = c.req.valid("json");
    return success(
      c,
      await Adapters.updatePost(serviceContext(c), id(c), { saveToken, data }),
    );
  },
);
route.get("/taxonomy", guard("taxonomy:read"), async (c) =>
  success(c, await Adapters.listTaxonomy(serviceContext(c))),
);
route.post(
  "/taxonomy/tags",
  guard("taxonomy:write", true),
  body(TagInputSchema),
  async (c) => {
    const tag = unwrapResult(
      await Tags.createTag(serviceContext(c), c.req.valid("json")),
    );
    return success(c, { id: tag.id, name: tag.name }, 201);
  },
);
route.patch(
  "/taxonomy/tags/:id",
  guard("taxonomy:write", true),
  body(TagInputSchema),
  async (c) => {
    const tag = unwrapResult(
      await Tags.updateTag(serviceContext(c), {
        id: id(c),
        data: c.req.valid("json"),
      }),
    );
    return success(c, { id: tag.id, name: tag.name });
  },
);
route.delete("/taxonomy/tags/:id", guard("taxonomy:write", true), async (c) =>
  success(
    c,
    unwrapResult(await Tags.deleteTag(serviceContext(c), { id: id(c) })),
  ),
);

route.get("/moments", guard("moments:read"), async (c) =>
  success(
    c,
    await Adapters.listMoments(
      serviceContext(c),
      parse(PageSchema, c.req.query()),
    ),
  ),
);
route.post(
  "/moments",
  guard("moments:write"),
  body(MomentFieldsSchema),
  async (c) =>
    success(
      c,
      await Adapters.createMoment(serviceContext(c), c.req.valid("json")),
      201,
    ),
);
route.get("/moments/:id", guard("moments:read"), async (c) =>
  success(c, await Adapters.readMoment(serviceContext(c), id(c))),
);
route.patch(
  "/moments/:id",
  guard("moments:write"),
  body(MomentUpdateSchema),
  async (c) =>
    success(
      c,
      await Adapters.updateMoment(
        serviceContext(c),
        id(c),
        c.req.valid("json"),
      ),
    ),
);
route.delete(
  "/moments/:id",
  guard("moments:write"),
  body(TokenInputSchema),
  async (c) =>
    success(
      c,
      unwrapResult(
        await Moments.deleteMoment(serviceContext(c), {
          id: id(c),
          ...c.req.valid("json"),
        }),
      ),
    ),
);
route.get("/comments", guard("comments:read"), async (c) => {
  const result = await Comments.getAllComments(
    serviceContext(c),
    parse(CommentListSchema, c.req.query()),
  );
  return success(c, {
    items: result.items.map(commentDto),
    total: result.total,
  });
});
route.post(
  "/comments",
  guard("comments:write"),
  body(CommentCreateSchema),
  async (c) =>
    success(
      c,
      await Adapters.createComment(serviceContext(c), c.req.valid("json")),
      201,
    ),
);
route.patch(
  "/comments/:id",
  guard("comments:write", true),
  body(CommentModerateSchema),
  async (c) =>
    success(
      c,
      commentDto(
        unwrapResult(
          await Comments.moderateComment(
            serviceContext(c),
            { id: id(c), ...c.req.valid("json") },
            c.get("agent").session.user.id,
          ),
        ),
      ),
    ),
);
route.delete("/comments/:id", guard("comments:write"), async (c) =>
  success(
    c,
    unwrapResult(
      await Comments.deleteComment(serviceContext(c), { id: id(c) }),
    ),
  ),
);
route.get("/media", guard("media:read"), async (c) => {
  const input = parse(MediaListSchema, c.req.query());
  const result = await Media.getMediaList(serviceContext(c), {
    limit: input.limit,
    search: input.search,
    cursor: input.offset || undefined,
  });
  return success(c, {
    items: result.items.map(mediaDto),
    nextCursor: result.nextCursor,
  });
});
route.post("/media", guard("media:write"), async (c) => {
  if (!c.req.header("content-type")?.startsWith("multipart/form-data"))
    throw new AgentApiError(
      "UNSUPPORTED_MEDIA_TYPE",
      415,
      "Use multipart/form-data.",
    );
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new AgentApiError(
      "VALIDATION_ERROR",
      400,
      "Malformed multipart body.",
    );
  }
  return success(
    c,
    await Adapters.uploadMedia(
      serviceContext(c),
      form,
      new URL(c.req.url).origin,
    ),
    201,
  );
});
route.post(
  "/media/delete",
  guard("media:write", true),
  body(z.object({ key: z.string().min(1).max(1000) }).strict()),
  async (c) =>
    success(
      c,
      unwrapResult(
        await Media.deleteImage(serviceContext(c), c.req.valid("json").key),
      ),
    ),
);
route.get("/analytics", guard("analytics:read"), async (c) =>
  success(c, await Adapters.analytics(serviceContext(c))),
);
route.notFound((c) =>
  c.json(
    {
      ok: false,
      error: { code: "NOT_FOUND", message: "Unknown Agent API operation." },
    },
    404,
  ),
);
export const agentApiRoute = route;

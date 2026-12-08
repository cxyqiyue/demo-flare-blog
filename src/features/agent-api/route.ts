import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { baseMiddleware } from "@/lib/hono/middlewares";
import * as Adapters from "./adapters";
import {
  ArticleWriteSchema,
  type AutomationIdentity,
  AutomationModeSchema,
  AutomationStore,
} from "./automation";
import {
  AGENT_SCOPES,
  AgentApiError,
  type AgentScope,
  GenerateArticleSchema,
  GenerateSlugSchema,
  IdSchema,
  KeyInputSchema,
  PairExchangeSchema,
  PostActionSchema,
  PostCreateSchema,
  PostListSchema,
  PostUpdateSchema,
  PreviewSummarySchema,
  RequestIdSchema,
  TaxonomyAssignmentSchema,
  TokenInputSchema,
} from "./contracts";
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
const keyIdSchema = z.string().regex(/^[a-f0-9]{24}$/);
const success = (c: AgentContext, data: unknown, status: 200 | 201 = 200) =>
  c.json({ ok: true, data }, status);
const automation = (c: AgentContext) => new AutomationStore(c.env.DB);
const guard = (scope?: AgentScope) =>
  createMiddleware<AgentHonoEnv>(async (c, next) => {
    await rateLimit(c, "authentication");
    const principal = await resolvePrincipal(c);
    if (scope) requireScope(principal, scope, c.env);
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
async function activePolicy(c: AgentContext) {
  const policy = await automation(c).policy();
  if (policy.mode === "off")
    throw new AgentApiError(
      "AUTOMATION_DISABLED",
      409,
      "Enable one article automation mode in the browser first.",
    );
  return { ...policy, mode: policy.mode };
}
async function browserContext(c: AgentContext) {
  const session = await browserSession(c, true);
  c.set("agent", {
    session,
    keyId: null,
    authType: "browser",
    scopes: [...AGENT_SCOPES],
  });
  return serviceContext(c);
}
async function approvalIdentity(
  c: AgentContext,
  ownerId: string,
  keyId: string,
): Promise<AutomationIdentity> {
  const key = await connectionStore(c.env).findKey(keyId);
  const binding = await automation(c).binding("key", keyId);
  if (
    !key ||
    key.owner_id !== ownerId ||
    key.revoked_at !== null ||
    (key.expires_at !== null && key.expires_at <= Date.now()) ||
    !binding
  )
    throw new AgentApiError(
      "CONNECTION_UNAVAILABLE",
      409,
      "Choose a current connection for the enabled mode.",
    );
  return { ownerId, keyId, mode: binding.mode, generation: binding.generation };
}

route.get("/spec", async (c) => {
  await rateLimit(c, "discovery");
  return success(c, agentSpec());
});
route.get("/capabilities", guard(), (c) => {
  const principal = c.get("agent");
  return success(c, {
    version: "1",
    authType: principal.authType,
    scopes: principal.scopes,
    ownership: "all",
    mode: principal.automation?.mode,
    generation: principal.automation?.generation,
    operations: OPERATIONS.map(([method, path, operationId, scope]) => ({
      method,
      path,
      operationId,
      available:
        (!scope || principal.scopes.includes(scope)) &&
        (!["assignTaxonomy", "uploadPostMedia"].includes(operationId) ||
          principal.scopes.includes("posts:write")),
    })),
    globalConfig: false,
    users: false,
    categoryMutations: false,
    mintKeys: false,
    createPairing: false,
    saveTokenRequired: true,
    historicalApprovalRequired: true,
    batchWrites: false,
  });
});

// Only a signed-in browser can select a mode, issue credentials, or approve a historical write.
route.use("/connections/*", async (c, next) => {
  await rateLimit(c, "connections:authentication");
  return next();
});
route.get("/connections/policy", async (c) => {
  await browserSession(c, true);
  return success(c, await automation(c).policy());
});
route.put(
  "/connections/policy",
  body(
    z
      .object({
        mode: AutomationModeSchema,
        expectedGeneration: z.number().int().nonnegative(),
      })
      .strict(),
  ),
  async (c) => {
    const session = await browserSession(c, true);
    await rateLimit(c, "connections:policy", { session, keyId: null });
    const input = c.req.valid("json");
    return success(
      c,
      await automation(c).setMode(input.mode, input.expectedGeneration),
    );
  },
);
route.get("/connections/keys", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:read", { session, keyId: null });
  const keys = await connectionStore(c.env).listKeys(session.user.id);
  return success(
    c,
    await Promise.all(
      keys.map(async (key) => ({
        ...key,
        binding: await automation(c).binding("key", key.id),
      })),
    ),
  );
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
    const policy = await activePolicy(c);
    const store = connectionStore(c.env);
    const result = await store.mint(session.user.id, c.req.valid("json"));
    try {
      await automation(c).bind("key", result.key.id, policy);
    } catch (error) {
      await store.revoke(session.user.id, result.key.id);
      throw error;
    }
    return success(c, { ...result, binding: policy }, 201);
  },
);
route.delete("/connections/keys/:id", async (c) => {
  const session = await browserSession(c);
  await rateLimit(c, "connections:revoke", { session, keyId: null });
  return success(
    c,
    await connectionStore(c.env).revoke(
      session.user.id,
      parse(keyIdSchema, c.req.param("id")),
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
    const policy = await activePolicy(c);
    const store = connectionStore(c.env);
    const result = await store.createPairing(
      session.user.id,
      c.req.valid("json"),
    );
    try {
      await automation(c).bind("pairing", result.pairing.id, policy);
    } catch (error) {
      await store.cancelPairing(session.user.id, result.pairing.id);
      throw error;
    }
    return success(c, { ...result, binding: policy }, 201);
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
  return success(c, {
    ...pairDto(row),
    binding: await automation(c).binding("pairing", row.id),
  });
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
route.get("/connections/posts/:id", async (c) =>
  success(c, await Adapters.readPost(await browserContext(c), id(c))),
);
route.get("/connections/posts/:id/revisions", async (c) =>
  success(c, await Adapters.listRevisions(await browserContext(c), id(c))),
);
route.get("/connections/approvals", async (c) => {
  const session = await browserSession(c, true);
  return success(c, await automation(c).listApprovals(session.user.id));
});
route.post(
  "/connections/approvals",
  body(
    ArticleWriteSchema.safeExtend({
      keyId: keyIdSchema,
      approvalId: z.never().optional(),
    }),
  ),
  async (c) => {
    const session = await browserSession(c, true);
    await rateLimit(c, "connections:approve", { session, keyId: null });
    const { keyId, ...input } = c.req.valid("json");
    const identity = await approvalIdentity(c, session.user.id, keyId);
    return success(c, await automation(c).approve(identity, input), 201);
  },
);
route.delete("/connections/approvals/:id", async (c) => {
  const session = await browserSession(c, true);
  return success(
    c,
    await automation(c).revokeApproval(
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
    const pairing = await store.pairingForCode(input.code);
    const binding =
      pairing && (await automation(c).binding("pairing", pairing.id));
    if (!pairing || !binding)
      throw new AgentApiError(
        "PAIRING_UNAVAILABLE",
        409,
        "This pairing is not valid for the enabled mode. Create a new pairing in the browser.",
      );
    const result = await store.exchange(input.code, input.requestId);
    try {
      await automation(c).bind("key", result.key.id, binding);
      const principal = await keyPrincipal(
        c.get("db"),
        c.env,
        result.token,
        binding.mode === "mcp" ? "mcp" : "http",
      );
      if (!principal)
        throw new AgentApiError(
          "PAIRING_UNAVAILABLE",
          409,
          "The connection changed during pairing. Create a new pairing in the browser.",
        );
    } catch (error) {
      await store.compensateExchange(
        pairing.owner_id,
        result.pairingId,
        result.key.id,
      );
      throw error;
    }
    return success(c, { ...result, binding }, 201);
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
      await Adapters.deletePost(serviceContext(c), id(c), c.req.valid("json")),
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
route.post(
  "/posts/:id/revisions",
  guard("posts:write"),
  body(TokenInputSchema),
  async (c) =>
    success(
      c,
      await Adapters.createRevision(
        serviceContext(c),
        id(c),
        c.req.valid("json"),
      ),
      201,
    ),
);
route.get("/posts/:id/revisions/:revisionId", guard("posts:read"), async (c) =>
  success(
    c,
    await Adapters.readRevision(serviceContext(c), id(c), id(c, "revisionId")),
  ),
);
route.delete(
  "/posts/:id/revisions/:revisionId",
  guard("posts:write"),
  body(TokenInputSchema),
  async (c) =>
    success(
      c,
      await Adapters.deleteRevision(
        serviceContext(c),
        id(c),
        id(c, "revisionId"),
        c.req.valid("json"),
      ),
    ),
);
route.post(
  "/posts/:id/revisions/:revisionId/restore",
  guard("posts:write"),
  body(TokenInputSchema),
  async (c) => {
    const input = c.req.valid("json");
    return success(
      c,
      await Adapters.restoreRevision(
        serviceContext(c),
        id(c),
        id(c, "revisionId"),
        input.saveToken,
        input.approvalId,
      ),
    );
  },
);
route.put(
  "/posts/:id/taxonomy",
  guard("posts:write"),
  body(TaxonomyAssignmentSchema),
  async (c) =>
    success(
      c,
      await Adapters.assignTaxonomy(
        serviceContext(c),
        id(c),
        c.req.valid("json"),
      ),
    ),
);
route.get("/taxonomy", guard("taxonomy:read"), async (c) =>
  success(c, await Adapters.listTaxonomy(serviceContext(c))),
);
route.post("/posts/:id/media", guard("media:write"), async (c) => {
  requireScope(c.get("agent"), "posts:write", c.env);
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
      id(c),
      form,
      new URL(c.req.url).origin,
    ),
    201,
  );
});
route.post(
  "/helpers/slug",
  guard("posts:write"),
  body(GenerateSlugSchema),
  async (c) =>
    success(
      c,
      await Adapters.generateSlug(serviceContext(c), c.req.valid("json")),
    ),
);
route.post(
  "/helpers/summary",
  guard("posts:write"),
  body(PreviewSummarySchema),
  async (c) =>
    success(
      c,
      await Adapters.previewSummary(serviceContext(c), c.req.valid("json")),
    ),
);
route.post(
  "/helpers/article",
  guard("posts:write"),
  body(GenerateArticleSchema),
  async (c) =>
    success(
      c,
      await Adapters.generateArticle(serviceContext(c), c.req.valid("json")),
    ),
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

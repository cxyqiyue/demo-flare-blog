import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { isSuperAdmin } from "@/lib/auth/access";
import { getActiveSession } from "@/lib/auth/session";
import type { DB } from "@/lib/db";
import { user } from "@/lib/db/schema/auth.table";
import { serverEnv } from "@/lib/env/server.env";
import { type AutomationIdentity, AutomationStore } from "./automation";
import { AgentApiError, type AgentScope } from "./contracts";
import {
  AgentConnectionStore,
  constantTimeEqual,
  digestSecret,
  readScopes,
} from "./store";

export type AgentPrincipal = {
  session: Session;
  scopes: AgentScope[];
  keyId: string | null;
  authType: "key" | "browser";
  automation?: AutomationIdentity;
};
export type AgentHonoEnv = {
  Bindings: Env;
  Variables: { agent: AgentPrincipal };
};
export type AgentContext = Context<AgentHonoEnv>;
export function connectionStore(env: Env) {
  return new AgentConnectionStore(env.DB, serverEnv(env).ADMIN_EMAIL);
}
/** Every automation entry requires the current super-administrator, including after demotion/ban. */
export function isLiveAdmin(
  actor: {
    role?: string | null;
    email: string;
    banned?: boolean | null;
    banExpires?: Date | number | null;
  },
  env: Env,
  now = Date.now(),
) {
  const until =
    actor.banExpires == null ? null : new Date(actor.banExpires).getTime();
  return (
    isSuperAdmin(actor, env) &&
    !(actor.banned && (until === null || until > now))
  );
}
export async function keyPrincipal(
  db: DB,
  env: Env,
  token: string,
  transport: "http" | "mcp" = "http",
): Promise<AgentPrincipal | null> {
  const match = /^afk_([a-f0-9]{24})\.[a-f0-9]{64}$/.exec(token);
  if (!match) return null;
  const key = await connectionStore(env).findKey(match[1]);
  if (
    !key ||
    key.revoked_at !== null ||
    (key.expires_at !== null && key.expires_at <= Date.now()) ||
    !constantTimeEqual(key.secret_hash, await digestSecret(token))
  )
    return null;
  const policy = await new AutomationStore(env.DB).binding("key", key.id);
  if (
    !policy ||
    (transport === "mcp"
      ? policy.mode !== "mcp"
      : !["api", "skill"].includes(policy.mode))
  )
    return null;
  const actor = await db.query.user.findFirst({
    where: eq(user.id, key.owner_id),
  });
  if (!actor || !isLiveAdmin(actor, env)) return null;
  const createdAt = new Date(key.created_at);
  const session: Session = {
    user: {
      ...actor,
      role: actor.role ?? "user",
      banned: actor.banned ?? false,
      banExpires: actor.banExpires == null ? null : new Date(actor.banExpires),
    },
    session: {
      id: `agent:${key.id}`,
      token: "",
      userId: actor.id,
      createdAt,
      updatedAt: createdAt,
      expiresAt: new Date(key.expires_at ?? 8640000000000000),
      ipAddress: null,
      userAgent: null,
      impersonatedBy: null,
    },
  };
  return {
    session,
    scopes: readScopes(key.scopes),
    keyId: key.id,
    authType: "key",
    automation: {
      ownerId: actor.id,
      keyId: key.id,
      mode: policy.mode,
      generation: policy.generation,
    },
  };
}
/** Revalidate long-lived MCP calls without retaining the original bearer secret. */
export async function refreshMcpPrincipal(
  db: DB,
  env: Env,
  identity: AutomationIdentity,
): Promise<AgentPrincipal | null> {
  if (identity.mode !== "mcp") return null;
  const key = await connectionStore(env).findKey(identity.keyId);
  if (
    !key ||
    key.owner_id !== identity.ownerId ||
    key.revoked_at !== null ||
    (key.expires_at !== null && key.expires_at <= Date.now())
  )
    return null;
  const binding = await new AutomationStore(env.DB).binding("key", key.id);
  if (
    !binding ||
    binding.mode !== "mcp" ||
    binding.generation !== identity.generation
  )
    return null;
  const actor = await db.query.user.findFirst({
    where: eq(user.id, key.owner_id),
  });
  if (!actor || !isLiveAdmin(actor, env)) return null;
  const createdAt = new Date(key.created_at);
  return {
    session: {
      user: {
        ...actor,
        role: actor.role ?? "user",
        banned: actor.banned ?? false,
        banExpires:
          actor.banExpires == null ? null : new Date(actor.banExpires),
      },
      session: {
        id: `agent:${key.id}`,
        token: "",
        userId: actor.id,
        createdAt,
        updatedAt: createdAt,
        expiresAt: new Date(key.expires_at ?? 8640000000000000),
        ipAddress: null,
        userAgent: null,
        impersonatedBy: null,
      },
    },
    keyId: key.id,
    authType: "key",
    scopes: readScopes(key.scopes),
    automation: identity,
  };
}
/** Article endpoints accept only a transport-bound key. Cookies cannot elevate or bypass it. */
export async function resolvePrincipal(
  c: AgentContext,
): Promise<AgentPrincipal> {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  const principal = match
    ? await keyPrincipal(c.get("db"), c.env, match[1])
    : null;
  if (!principal)
    throw new AgentApiError(
      "UNAUTHORIZED",
      401,
      "A current connection for the enabled article automation mode is required.",
    );
  return principal;
}
export function requireSameOrigin(request: Request) {
  if (
    request.headers.get("origin") !== new URL(request.url).origin ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new AgentApiError(
      "ORIGIN_REQUIRED",
      403,
      "Use a same-origin browser request.",
    );
}
/** Key management never accepts bearer auth, even with a valid cookie. Recovery remains owner-scoped. */
export async function browserSession(
  c: AgentContext,
  mint = false,
): Promise<Session> {
  if (c.req.raw.headers.has("authorization"))
    throw new AgentApiError(
      "BROWSER_SESSION_REQUIRED",
      403,
      "Use a signed-in browser session to manage connections.",
    );
  if (c.req.method !== "GET" && c.req.method !== "HEAD")
    requireSameOrigin(c.req.raw);
  const session = await getActiveSession(c.get("auth"), c.req.raw.headers);
  if (!session)
    throw new AgentApiError(
      "BROWSER_SESSION_REQUIRED",
      401,
      "Sign in to manage connections.",
    );
  if (mint && !isLiveAdmin(session.user, c.env))
    throw new AgentApiError(
      "FORBIDDEN",
      403,
      "Current super-administrator access is required.",
    );
  return session;
}
export function requireScope(
  principal: AgentPrincipal,
  scope: AgentScope,
  env: Env,
  _superAdmin = true,
) {
  if (
    !principal.scopes.includes(scope) ||
    !isLiveAdmin(principal.session.user, env)
  )
    throw new AgentApiError(
      "FORBIDDEN",
      403,
      "This scope and current super-administrator permission are required.",
    );
}
export async function rateLimit(
  c: AgentContext,
  operation: string,
  principal?: Pick<AgentPrincipal, "session" | "keyId">,
) {
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const identifiers: [string, number][] = [
    [`agent-api:ip:${ip}:${operation}`, 60],
  ];
  if (principal)
    identifiers.push([
      `agent-api:user:${principal.session.user.id}:${operation}`,
      60,
    ]);
  if (principal?.keyId)
    identifiers.push([`agent-api:key:${principal.keyId}:${operation}`, 40]);
  // One owner-wide write budget applies across transports, actions and credential rotation.
  if (
    principal &&
    c.req.method !== "GET" &&
    c.req.method !== "HEAD" &&
    !operation.startsWith("connections:")
  )
    identifiers.push([
      `article-automation:owner:${principal.session.user.id}:write`,
      12,
    ]);
  for (const [identifier, capacity] of identifiers) {
    const limiter = c.env.RATE_LIMITER.get(
      c.env.RATE_LIMITER.idFromName(identifier),
    );
    const result = await limiter.checkLimit({ capacity, interval: "1m" });
    if (!result.allowed) {
      c.header(
        "Retry-After",
        String(Math.max(1, Math.ceil((result.retryAfterMs ?? 60000) / 1000))),
      );
      throw new AgentApiError(
        "RATE_LIMITED",
        429,
        "Too many requests. Observe Retry-After before retrying.",
      );
    }
  }
}
export function serviceContext(c: AgentContext) {
  const principal = c.get("agent");
  if (!principal?.session)
    throw new AgentApiError(
      "UNAUTHORIZED",
      401,
      "A current actor is required.",
    );
  return {
    db: c.get("db"),
    env: c.env,
    session: principal.session,
    principal: { subject: principal.session.user.id },
    automation: principal.automation,
    viewer: {
      userId: principal.session.user.id,
      isSuperAdmin: isSuperAdmin(principal.session.user, c.env),
      unlockTokens: [] as string[],
    },
    executionCtx: c.executionCtx,
  };
}

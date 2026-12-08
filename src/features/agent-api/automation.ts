import { z } from "zod";
import { AgentApiError, IdSchema, SaveTokenSchema } from "./contracts";

export const AutomationModeSchema = z.enum(["off", "api", "mcp", "skill"]);
export type AutomationMode = z.infer<typeof AutomationModeSchema>;
export type ActiveAutomationMode = Exclude<AutomationMode, "off">;
export type AutomationPolicy = { mode: AutomationMode; generation: number };
export type ActiveAutomationPolicy = {
  mode: ActiveAutomationMode;
  generation: number;
};
export type AutomationIdentity = {
  ownerId: string;
  keyId: string;
  mode: ActiveAutomationMode;
  generation: number;
};
export const ArticleActionSchema = z.enum([
  "update",
  "delete",
  "publish",
  "unpublish",
  "sync",
  "restore",
  "pin",
  "backup",
  "revision-delete",
  "upload",
]);
export type ArticleAction = z.infer<typeof ArticleActionSchema>;
const ArticleIdSchema = z.union([z.number(), z.string()]).pipe(IdSchema);
export const ArticleWriteSchema = z
  .object({
    postId: ArticleIdSchema,
    saveToken: SaveTokenSchema,
    action: ArticleActionSchema,
    approvalId: z.uuid().optional(),
    revisionId: ArticleIdSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const needsRevision =
      value.action === "restore" || value.action === "revision-delete";
    if (needsRevision !== (value.revisionId !== undefined))
      context.addIssue({
        code: "custom",
        path: ["revisionId"],
        message:
          "A revision ID is required only for restore and revision-delete.",
      });
  });
export type ArticleWriteInput = z.infer<typeof ArticleWriteSchema>;
export type ArticleApprovalInput = Omit<ArticleWriteInput, "approvalId">;
export const APPROVAL_LIFETIME_MS = 600000;

const GenerationSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
const PolicySchema = z.object({
  mode: AutomationModeSchema,
  generation: GenerationSchema,
});
const IdentitySchema = z
  .object({
    ownerId: z.string().min(1),
    keyId: z.string().min(1),
    mode: z.enum(["api", "mcp", "skill"]),
    generation: GenerationSchema,
  })
  .strict();
const NEVER_PUBLISHED = `p.status = 'draft' AND p.publication_generation = 0
  AND p.public_snapshot_json IS NULL AND p.public_content_json IS NULL
  AND p.public_slug IS NULL AND p.published_at IS NULL`;
// The configured super-administrator is checked by the browser/key authentication boundary.
// This independent SQL guard checks the live owner, ban state and credential on every write.
const LIVE_IDENTITY = `EXISTS (
  SELECT 1 FROM agent_automation_policy ap
  JOIN agent_automation_bindings ab ON ab.kind = 'key' AND ab.mode = ap.mode AND ab.generation = ap.generation
  JOIN agent_api_keys ak ON ak.id = ab.id
  JOIN user au ON au.id = ak.owner_id
  WHERE ap.id = 1 AND ap.mode = ? AND ap.generation = ?
    AND ak.id = ? AND ak.owner_id = ? AND ak.revoked_at IS NULL AND (ak.expires_at IS NULL OR ak.expires_at > ?)
    AND (COALESCE(au.banned, 0) = 0 OR (au.ban_expires IS NOT NULL AND au.ban_expires <= ?))
)`;
const FREE_DRAFT_ACTIONS = new Set<ArticleAction>([
  "update",
  "publish",
  "sync",
  "pin",
  "backup",
  "upload",
]);

type ApprovalRow = {
  id: string;
  owner_id: string;
  key_id: string;
  mode: ActiveAutomationMode;
  generation: number;
  post_id: number;
  save_token: string;
  action: ArticleAction;
  revision_id: number | null;
  created_at: number;
  expires_at: number;
  consumed_at: number | null;
  revoked_at: number | null;
  key_name?: string;
  key_prefix?: string;
  post_title?: string;
};
export type ArticleApproval = {
  id: string;
  ownerId: string;
  keyId: string;
  keyName: string | null;
  keyPrefix: string | null;
  mode: ActiveAutomationMode;
  generation: number;
  postId: number;
  postTitle: string | null;
  action: ArticleAction;
  revisionId: number | null;
  saveToken: string;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
  revokedAt: number | null;
};
function approvalDto(row: ApprovalRow): ArticleApproval {
  return {
    id: row.id,
    ownerId: row.owner_id,
    keyId: row.key_id,
    keyName: row.key_name ?? null,
    keyPrefix: row.key_prefix ?? null,
    mode: row.mode,
    generation: row.generation,
    postId: row.post_id,
    postTitle: row.post_title ?? null,
    action: row.action,
    revisionId: row.revision_id,
    saveToken: row.save_token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    revokedAt: row.revoked_at,
  };
}

/** Persisted, fail-closed policy. No process-local ownership or client-declared mode is trusted. */
export class AutomationStore {
  constructor(
    private readonly db: D1Database,
    private readonly clock = Date.now,
  ) {}

  private values(identity: AutomationIdentity, now: number) {
    IdentitySchema.parse(identity);
    return [
      identity.mode,
      identity.generation,
      identity.keyId,
      identity.ownerId,
      now,
      now,
    ];
  }
  async policy(): Promise<AutomationPolicy> {
    // Missing migration/table is deliberately not caught and must never enable automation.
    const row = await this.db
      .prepare(
        "SELECT mode, generation FROM agent_automation_policy WHERE id = 1",
      )
      .first<AutomationPolicy>();
    if (!row)
      throw new AgentApiError(
        "POLICY_UNAVAILABLE",
        503,
        "Article automation policy is unavailable.",
      );
    return PolicySchema.parse(row);
  }
  async setMode(
    mode: AutomationMode,
    expectedGeneration: number,
  ): Promise<AutomationPolicy> {
    AutomationModeSchema.parse(mode);
    GenerationSchema.max(Number.MAX_SAFE_INTEGER - 1).parse(expectedGeneration);
    const row = await this.db
      .prepare(`UPDATE agent_automation_policy SET mode = ?, generation = generation + 1
      WHERE id = 1 AND generation = ? RETURNING mode, generation`)
      .bind(mode, expectedGeneration)
      .first<AutomationPolicy>();
    if (!row)
      throw new AgentApiError(
        "POLICY_CONFLICT",
        409,
        "The article automation policy changed. Refresh before choosing a mode.",
      );
    return PolicySchema.parse(row);
  }
  async bind(
    kind: "key" | "pairing",
    id: string,
    policy: AutomationPolicy,
  ): Promise<ActiveAutomationPolicy> {
    z.enum(["key", "pairing"]).parse(kind);
    z.string().min(1).parse(id);
    PolicySchema.parse(policy);
    if (policy.mode === "off")
      throw new AgentApiError(
        "AUTOMATION_DISABLED",
        403,
        "Article automation is disabled.",
      );
    const now = this.clock();
    // A binding is immutable. An old key/pairing cannot acquire a new epoch after switching.
    const source = kind === "key" ? "agent_api_keys" : "agent_pairings";
    const active =
      kind === "key" ? "c.revoked_at IS NULL" : "c.state = 'pending'";
    const expiry = kind === "key" ? "(c.expires_at IS NULL OR c.expires_at > ?)" : "c.expires_at > ?";
    await this.db
      .prepare(`INSERT OR IGNORE INTO agent_automation_bindings (kind, id, mode, generation, created_at)
      SELECT ?, c.id, p.mode, p.generation, ? FROM ${source} c
      JOIN user u ON u.id = c.owner_id JOIN agent_automation_policy p ON p.id = 1
      WHERE c.id = ? AND p.mode = ? AND p.generation = ? AND ${active} AND ${expiry}
      AND (COALESCE(u.banned, 0) = 0 OR (u.ban_expires IS NOT NULL AND u.ban_expires <= ?))`)
      .bind(kind, now, id, policy.mode, policy.generation, now, now)
      .run();
    const current = await this.binding(kind, id);
    if (
      !current ||
      current.mode !== policy.mode ||
      current.generation !== policy.generation
    )
      throw new AgentApiError(
        "POLICY_CONFLICT",
        409,
        "The credential could not be bound to the current automation policy.",
      );
    return current;
  }
  async binding(
    kind: "key" | "pairing",
    id: string,
  ): Promise<ActiveAutomationPolicy | null> {
    z.enum(["key", "pairing"]).parse(kind);
    const now = this.clock();
    const source = kind === "key" ? "agent_api_keys" : "agent_pairings";
    const active =
      kind === "key"
        ? "c.revoked_at IS NULL"
        : "c.state IN ('pending', 'claiming', 'issued')";
    const expiry = kind === "key" ? "(c.expires_at IS NULL OR c.expires_at > ?)" : "c.expires_at > ?";
    const row = await this.db
      .prepare(`SELECT b.mode, b.generation FROM agent_automation_bindings b
      JOIN agent_automation_policy p ON p.id = 1 AND p.mode = b.mode AND p.generation = b.generation
      JOIN ${source} c ON c.id = b.id JOIN user u ON u.id = c.owner_id
      WHERE b.kind = ? AND b.id = ? AND b.mode <> 'off' AND ${active} AND ${expiry}
      AND (COALESCE(u.banned, 0) = 0 OR (u.ban_expires IS NOT NULL AND u.ban_expires <= ?))`)
      .bind(kind, id, now, now)
      .first<ActiveAutomationPolicy>();
    if (!row) return null;
    const parsed = PolicySchema.parse(row);
    return parsed.mode === "off"
      ? null
      : { mode: parsed.mode, generation: parsed.generation };
  }
  async recordDraft(
    identity: AutomationIdentity,
    postId: number,
  ): Promise<void> {
    IdSchema.parse(postId);
    const now = this.clock();
    const row = await this.db
      .prepare(`INSERT INTO agent_article_provenance
      (post_id, owner_id, key_id, mode, generation, created_at)
      SELECT p.id, ?, ?, ?, ?, ? FROM posts p WHERE p.id = ? AND p.author_id = ?
      AND ${NEVER_PUBLISHED} AND ${LIVE_IDENTITY}
      ON CONFLICT(post_id) DO NOTHING RETURNING post_id`)
      .bind(
        identity.ownerId,
        identity.keyId,
        identity.mode,
        identity.generation,
        now,
        postId,
        identity.ownerId,
        ...this.values(identity, now),
      )
      .first<{ post_id: number }>();
    if (!row)
      throw new AgentApiError(
        "DRAFT_PROVENANCE_REJECTED",
        403,
        "Only a newly created, never-published draft can be recorded for this connection.",
      );
  }
  private async assertCurrent(
    identity: AutomationIdentity,
    input: ArticleWriteInput,
    now: number,
  ): Promise<void> {
    if (
      !(await this.db
        .prepare(`SELECT 1 WHERE ${LIVE_IDENTITY}`)
        .bind(...this.values(identity, now))
        .first())
    )
      throw new AgentApiError(
        "AUTOMATION_CONNECTION_INVALID",
        403,
        "This connection is no longer active in the current automation policy.",
      );
    const post = await this.db
      .prepare("SELECT save_token FROM posts WHERE id = ?")
      .bind(input.postId)
      .first<{ save_token: string }>();
    if (!post)
      throw new AgentApiError("POST_NOT_FOUND", 404, "Article not found.");
    if (post.save_token !== input.saveToken)
      throw new AgentApiError(
        "SAVE_TOKEN_CONFLICT",
        409,
        "The article changed. Read the latest version and request a new approval when required.",
      );
    if (
      input.revisionId !== undefined &&
      !(await this.db
        .prepare("SELECT 1 FROM post_revisions WHERE id = ? AND post_id = ?")
        .bind(input.revisionId, input.postId)
        .first())
    )
      throw new AgentApiError(
        "REVISION_NOT_FOUND",
        404,
        "Article revision not found.",
      );
  }
  async authorizeWrite(
    identity: AutomationIdentity,
    input: ArticleWriteInput,
  ): Promise<void> {
    input = ArticleWriteSchema.parse(input);
    const now = this.clock();
    await this.assertCurrent(identity, input, now);
    if (input.approvalId) {
      const consumed = await this.db
        .prepare(`UPDATE agent_article_approvals SET consumed_at = ?
        WHERE id = ? AND owner_id = ? AND key_id = ? AND mode = ? AND generation = ?
        AND post_id = ? AND save_token = ? AND action = ? AND revision_id IS ?
        AND consumed_at IS NULL AND revoked_at IS NULL AND created_at <= ? AND expires_at > ?
        AND EXISTS (SELECT 1 FROM posts p WHERE p.id = ? AND p.save_token = ?)
        AND ${LIVE_IDENTITY} RETURNING id`)
        .bind(
          now,
          input.approvalId,
          identity.ownerId,
          identity.keyId,
          identity.mode,
          identity.generation,
          input.postId,
          input.saveToken,
          input.action,
          input.revisionId ?? null,
          now,
          now,
          input.postId,
          input.saveToken,
          ...this.values(identity, now),
        )
        .first<{ id: string }>();
      if (!consumed)
        throw new AgentApiError(
          "APPROVAL_INVALID",
          403,
          "The approval is expired, consumed, revoked or does not match this exact operation.",
        );
      // A grant is never returned to circulation after this point, including service failures.
      await this.db
        .prepare(
          "UPDATE agent_article_provenance SET sealed_at = COALESCE(sealed_at, ?) WHERE post_id = ?",
        )
        .bind(now, input.postId)
        .run();
      return;
    }
    if (FREE_DRAFT_ACTIONS.has(input.action)) {
      // Publication seals ownership before invoking any publication service. A failed publish is
      // conservatively protected too. Browser publication is independently caught by post state.
      const sealAt =
        input.action === "publish" || input.action === "sync" ? now : null;
      const row = await this.db
        .prepare(`UPDATE agent_article_provenance SET sealed_at = COALESCE(sealed_at, ?)
        WHERE post_id = ? AND owner_id = ? AND key_id = ? AND mode = ? AND generation = ? AND sealed_at IS NULL
        AND EXISTS (SELECT 1 FROM posts p WHERE p.id = ? AND p.save_token = ? AND ${NEVER_PUBLISHED})
        AND ${LIVE_IDENTITY} RETURNING post_id`)
        .bind(
          sealAt,
          input.postId,
          identity.ownerId,
          identity.keyId,
          identity.mode,
          identity.generation,
          input.postId,
          input.saveToken,
          ...this.values(identity, now),
        )
        .first<{ post_id: number }>();
      if (row) return;
    }
    throw new AgentApiError(
      "APPROVAL_REQUIRED",
      403,
      "Approve this single article operation in the browser before writing.",
      {
        postId: input.postId,
        action: input.action,
        revisionId: input.revisionId ?? null,
        saveToken: input.saveToken,
      },
    );
  }
  async approve(
    identity: AutomationIdentity,
    input: ArticleApprovalInput,
  ): Promise<ArticleApproval> {
    input = ArticleWriteSchema.parse(input);
    const now = this.clock();
    await this.assertCurrent(identity, input, now);
    const id = crypto.randomUUID();
    const revisionGuard =
      input.revisionId === undefined
        ? "1"
        : "EXISTS (SELECT 1 FROM post_revisions r WHERE r.id = ? AND r.post_id = p.id)";
    const row = await this.db
      .prepare(`INSERT INTO agent_article_approvals
      (id, owner_id, key_id, mode, generation, post_id, save_token, action, revision_id, created_at, expires_at)
      SELECT ?, ?, ?, ?, ?, p.id, p.save_token, ?, ?, ?, ? FROM posts p
      WHERE p.id = ? AND p.save_token = ? AND ${revisionGuard} AND ${LIVE_IDENTITY} RETURNING *`)
      .bind(
        id,
        identity.ownerId,
        identity.keyId,
        identity.mode,
        identity.generation,
        input.action,
        input.revisionId ?? null,
        now,
        now + APPROVAL_LIFETIME_MS,
        input.postId,
        input.saveToken,
        ...(input.revisionId === undefined ? [] : [input.revisionId]),
        ...this.values(identity, now),
      )
      .first<ApprovalRow>();
    if (!row)
      throw new AgentApiError(
        "APPROVAL_CONFLICT",
        409,
        "The article or connection changed before approval. Refresh and review again.",
      );
    return approvalDto(row);
  }
  async listApprovals(ownerId: string): Promise<ArticleApproval[]> {
    const rows = await this.db
      .prepare(`SELECT a.id, a.owner_id, a.key_id, a.mode, a.generation,
      a.post_id, a.save_token, a.action, a.revision_id, a.created_at, a.expires_at, a.consumed_at, a.revoked_at,
      k.name AS key_name, k.prefix AS key_prefix, p.title AS post_title
      FROM agent_article_approvals a JOIN agent_api_keys k ON k.id = a.key_id JOIN posts p ON p.id = a.post_id
      WHERE a.owner_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 100`)
      .bind(ownerId)
      .all<ApprovalRow>();
    return rows.results.map(approvalDto);
  }
  async revokeApproval(
    ownerId: string,
    id: string,
  ): Promise<{ id: string; revoked: true }> {
    const row = await this.db
      .prepare(`UPDATE agent_article_approvals SET revoked_at = COALESCE(revoked_at, ?)
      WHERE owner_id = ? AND id = ? RETURNING id`)
      .bind(this.clock(), ownerId, id)
      .first<{ id: string }>();
    if (!row)
      throw new AgentApiError("APPROVAL_NOT_FOUND", 404, "Approval not found.");
    return { id: row.id, revoked: true };
  }
}

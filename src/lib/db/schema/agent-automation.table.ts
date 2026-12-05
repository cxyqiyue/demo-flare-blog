import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { AgentApiKeysTable } from "./agent-api.table";
import { user } from "./auth.table";
import { PostsTable } from "./posts.table";

const ACTIVE_MODES = ["api", "mcp", "skill"] as const;
const ARTICLE_ACTIONS = [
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
] as const;

export const AgentAutomationPolicyTable = sqliteTable(
  "agent_automation_policy",
  {
    id: integer("id").primaryKey(),
    mode: text("mode", { enum: ["off", ...ACTIVE_MODES] }).notNull(),
    generation: integer("generation").notNull(),
  },
  (t) => [
    check("agent_automation_singleton_check", sql`${t.id} = 1`),
    check(
      "agent_automation_mode_check",
      sql`${t.mode} IN ('off', 'api', 'mcp', 'skill')`,
    ),
    check("agent_automation_generation_check", sql`${t.generation} >= 0`),
  ],
);

/** Immutable credential-to-epoch binding; old bindings are not upgraded on mode changes. */
export const AgentAutomationBindingsTable = sqliteTable(
  "agent_automation_bindings",
  {
    kind: text("kind", { enum: ["key", "pairing"] }).notNull(),
    id: text("id").notNull(),
    mode: text("mode", { enum: ACTIVE_MODES }).notNull(),
    generation: integer("generation").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.id] }),
    check(
      "agent_automation_binding_kind_check",
      sql`${t.kind} IN ('key', 'pairing')`,
    ),
    check(
      "agent_automation_binding_mode_check",
      sql`${t.mode} IN ('api', 'mcp', 'skill')`,
    ),
    check(
      "agent_automation_binding_generation_check",
      sql`${t.generation} >= 0`,
    ),
  ],
);

export const AgentArticleProvenanceTable = sqliteTable(
  "agent_article_provenance",
  {
    postId: integer("post_id")
      .primaryKey()
      .references(() => PostsTable.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    keyId: text("key_id")
      .notNull()
      .references(() => AgentApiKeysTable.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: ACTIVE_MODES }).notNull(),
    generation: integer("generation").notNull(),
    createdAt: integer("created_at").notNull(),
    sealedAt: integer("sealed_at"),
  },
  (t) => [
    index("agent_article_provenance_key_idx").on(t.keyId),
    check(
      "agent_article_provenance_mode_check",
      sql`${t.mode} IN ('api', 'mcp', 'skill')`,
    ),
    check(
      "agent_article_provenance_generation_check",
      sql`${t.generation} >= 0`,
    ),
  ],
);

/** Metadata only: never bearer tokens, pairing codes, or article bodies. */
export const AgentArticleApprovalsTable = sqliteTable(
  "agent_article_approvals",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    keyId: text("key_id")
      .notNull()
      .references(() => AgentApiKeysTable.id, { onDelete: "cascade" }),
    mode: text("mode", { enum: ACTIVE_MODES }).notNull(),
    generation: integer("generation").notNull(),
    postId: integer("post_id")
      .notNull()
      .references(() => PostsTable.id, { onDelete: "cascade" }),
    saveToken: text("save_token").notNull(),
    action: text("action", { enum: ARTICLE_ACTIONS }).notNull(),
    revisionId: integer("revision_id"),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    consumedAt: integer("consumed_at"),
    revokedAt: integer("revoked_at"),
  },
  (t) => [
    index("agent_article_approvals_owner_idx").on(t.ownerId, t.createdAt),
    check(
      "agent_article_approval_mode_check",
      sql`${t.mode} IN ('api', 'mcp', 'skill')`,
    ),
    check("agent_article_approval_generation_check", sql`${t.generation} >= 0`),
    check(
      "agent_article_approval_token_check",
      sql`length(${t.saveToken}) BETWEEN 1 AND 256`,
    ),
    check(
      "agent_article_approval_action_check",
      sql`${t.action} IN ('update', 'delete', 'publish', 'unpublish', 'sync', 'restore', 'pin', 'backup', 'revision-delete', 'upload')`,
    ),
    check(
      "agent_article_approval_revision_check",
      sql`(${t.action} IN ('restore', 'revision-delete') AND ${t.revisionId} IS NOT NULL AND ${t.revisionId} > 0) OR (${t.action} NOT IN ('restore', 'revision-delete') AND ${t.revisionId} IS NULL)`,
    ),
    check(
      "agent_article_approval_lifetime_check",
      sql`${t.expiresAt} > ${t.createdAt} AND ${t.expiresAt} <= ${t.createdAt} + 600000`,
    ),
  ],
);

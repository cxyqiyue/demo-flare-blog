import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth.table";

/** A cancelled intent cannot issue credentials later, even after an unknown receipt. */
export const AgentConnectionCancellationsTable = sqliteTable(
  "agent_connection_cancellations",
  {
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requestId: text("request_id").notNull(),
    cancelledAt: integer("cancelled_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.requestId] })],
);

/** Secret material is never stored: only SHA-256 digests and display metadata. */
export const AgentApiKeysTable = sqliteTable(
  "agent_api_keys",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    secretHash: text("secret_hash").notNull(),
    scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
    requestId: text("request_id").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at"),
    revokedAt: integer("revoked_at"),
    lastUsedAt: integer("last_used_at"),
  },
  (t) => [
    index("agent_api_keys_owner_idx").on(t.ownerId),
    uniqueIndex("agent_api_keys_receipt_idx").on(t.ownerId, t.requestId),
    check(
      "agent_api_keys_lifetime_check",
      sql`${t.expiresAt} IS NULL OR (${t.expiresAt} > ${t.createdAt} AND ${t.expiresAt} <= ${t.createdAt} + 3153600000000)`,
    ),
  ],
);

export const AgentPairingsTable = sqliteTable(
  "agent_pairings",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    codeHash: text("code_hash").notNull(),
    scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
    lifetimeDays: integer("lifetime_days"),
    requestId: text("request_id").notNull(),
    claimRequestId: text("claim_request_id"),
    keyId: text("key_id").references(() => AgentApiKeysTable.id, {
      onDelete: "set null",
    }),
    state: text("state", {
      enum: ["pending", "claiming", "issued", "cancelled", "failed"],
    }).notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    claimedAt: integer("claimed_at"),
  },
  (t) => [
    uniqueIndex("agent_pairings_code_idx").on(t.codeHash),
    uniqueIndex("agent_pairings_receipt_idx").on(t.ownerId, t.requestId),
    uniqueIndex("agent_pairings_one_active_idx")
      .on(t.ownerId)
      .where(sql`${t.state} IN ('pending', 'claiming')`),
    index("agent_pairings_owner_idx").on(t.ownerId),
    check(
      "agent_pairings_lifetime_check",
      sql`${t.lifetimeDays} IS NULL OR ${t.lifetimeDays} BETWEEN 1 AND 36500`,
    ),
    check(
      "agent_pairings_state_check",
      sql`${t.state} IN ('pending', 'claiming', 'issued', 'cancelled', 'failed')`,
    ),
    check(
      "agent_pairings_expiry_check",
      sql`${t.expiresAt} > ${t.createdAt} AND ${t.expiresAt} <= ${t.createdAt} + 600000`,
    ),
  ],
);

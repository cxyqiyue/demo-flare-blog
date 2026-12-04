import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/** Provider-aware references include URLs that have no Media row yet. */
export const MediaReferencesTable = sqliteTable(
  "media_references",
  {
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    provider: text("provider").notNull(),
    key: text("key").notNull(),
    urlKey: text("url_key"),
  },
  (table) => [
    primaryKey({
      columns: [table.sourceType, table.sourceId, table.provider, table.key],
    }),
    index("media_references_identity_idx").on(table.provider, table.key),
    index("media_references_url_idx").on(table.urlKey),
  ],
);

/** Checked strings let SQLite reject older writers that bypass the reference guard. */
export const MediaReferenceSourcesTable = sqliteTable(
  "media_reference_sources",
  {
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    stringsJson: text("strings_json").notNull(),
    checkedEpoch: integer("checked_epoch").notNull().default(-1),
  },
  (table) => [primaryKey({ columns: [table.sourceType, table.sourceId] })],
);

export const MediaReferenceStateTable = sqliteTable("media_reference_state", {
  id: integer("id").primaryKey(),
  sourceEpoch: integer("source_epoch").notNull().default(0),
  scannedEpoch: integer("scanned_epoch").notNull().default(-1),
});

/** Tombstones survive cleanup: stale restores cannot resurrect deleted URLs. */
export const MediaDeletionLedgerTable = sqliteTable(
  "media_deletion_ledger",
  {
    provider: text("provider").notNull(),
    key: text("key").notNull(),
    objectKey: text("object_key").notNull(),
    url: text("url").notNull(),
    urlKey: text("url_key"),
    operation: text("operation", { enum: ["delete", "move"] })
      .notNull()
      .default("delete"),
    state: text("state", { enum: ["pending", "blocked", "done"] })
      .notNull()
      .default("pending"),
    version: text("version"),
    remoteIdentity: text("remote_identity"),
    mediaId: integer("media_id"),
    messageId: text("message_id"),
    targetKey: text("target_key"),
    targetUrl: text("target_url"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.key] }),
    index("media_deletion_ledger_url_idx").on(table.urlKey),
    index("media_deletion_ledger_message_idx").on(
      table.provider,
      table.messageId,
    ),
  ],
);

export type MediaDeletionLedger = typeof MediaDeletionLedgerTable.$inferSelect;

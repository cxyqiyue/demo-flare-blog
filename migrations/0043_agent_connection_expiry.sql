-- Rebuild the credential tables with foreign keys ON. Back up and remove children first
-- so DROP TABLE cannot cascade away pairing links, provenance or approvals.
-- Wrangler applies each migration transactionally; no permission/binding is rewritten.
--> statement-breakpoint
CREATE TABLE `__expiry_agent_pairings` AS SELECT * FROM `agent_pairings`;
--> statement-breakpoint
CREATE TABLE `__expiry_agent_article_provenance` AS SELECT * FROM `agent_article_provenance`;
--> statement-breakpoint
CREATE TABLE `__expiry_agent_article_approvals` AS SELECT * FROM `agent_article_approvals`;
--> statement-breakpoint
CREATE TABLE `__expiry_agent_api_keys` AS SELECT * FROM `agent_api_keys`;
--> statement-breakpoint
DROP TABLE `agent_pairings`;
--> statement-breakpoint
DROP TABLE `agent_article_provenance`;
--> statement-breakpoint
DROP TABLE `agent_article_approvals`;
--> statement-breakpoint
DROP TABLE `agent_api_keys`;
--> statement-breakpoint
CREATE TABLE `agent_api_keys` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `name` text NOT NULL,
  `prefix` text NOT NULL,
  `secret_hash` text NOT NULL,
  `scopes` text NOT NULL,
  `request_id` text NOT NULL,
  `created_at` integer NOT NULL,
  `expires_at` integer,
  `revoked_at` integer,
  `last_used_at` integer,
  CHECK (`expires_at` IS NULL OR (`expires_at` > `created_at` AND `expires_at` <= `created_at` + 3153600000000))
);
--> statement-breakpoint
CREATE INDEX `agent_api_keys_owner_idx` ON `agent_api_keys` (`owner_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_api_keys_receipt_idx` ON `agent_api_keys` (`owner_id`, `request_id`);
--> statement-breakpoint
--> statement-breakpoint
CREATE TABLE `agent_pairings` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `name` text NOT NULL,
  `code_hash` text NOT NULL,
  `scopes` text NOT NULL,
  `lifetime_days` integer CHECK (`lifetime_days` IS NULL OR `lifetime_days` BETWEEN 1 AND 36500),
  `request_id` text NOT NULL,
  `claim_request_id` text,
  `key_id` text REFERENCES `agent_api_keys`(`id`) ON DELETE SET NULL,
  `state` text NOT NULL CHECK (`state` IN ('pending', 'claiming', 'issued', 'cancelled', 'failed')),
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `claimed_at` integer,
  CHECK (`expires_at` > `created_at` AND `expires_at` <= `created_at` + 600000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_pairings_code_idx` ON `agent_pairings` (`code_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_pairings_receipt_idx` ON `agent_pairings` (`owner_id`, `request_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_pairings_one_active_idx` ON `agent_pairings` (`owner_id`) WHERE `state` IN ('pending', 'claiming');
--> statement-breakpoint
CREATE INDEX `agent_pairings_owner_idx` ON `agent_pairings` (`owner_id`);
--> statement-breakpoint
CREATE TABLE `agent_article_provenance` (
  `post_id` integer PRIMARY KEY NOT NULL REFERENCES `posts`(`id`) ON DELETE CASCADE,
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `key_id` text NOT NULL REFERENCES `agent_api_keys`(`id`) ON DELETE CASCADE,
  `mode` text NOT NULL CHECK (`mode` IN ('api', 'mcp', 'skill')),
  `generation` integer NOT NULL CHECK (`generation` >= 0),
  `created_at` integer NOT NULL,
  `sealed_at` integer
);
--> statement-breakpoint
CREATE INDEX `agent_article_provenance_key_idx` ON `agent_article_provenance` (`key_id`);
--> statement-breakpoint
CREATE TABLE `agent_article_approvals` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `key_id` text NOT NULL REFERENCES `agent_api_keys`(`id`) ON DELETE CASCADE,
  `mode` text NOT NULL CHECK (`mode` IN ('api', 'mcp', 'skill')),
  `generation` integer NOT NULL CHECK (`generation` >= 0),
  `post_id` integer NOT NULL REFERENCES `posts`(`id`) ON DELETE CASCADE,
  `save_token` text NOT NULL CHECK (length(`save_token`) BETWEEN 1 AND 256),
  `action` text NOT NULL CHECK (`action` IN ('update', 'delete', 'publish', 'unpublish', 'sync', 'restore', 'pin', 'backup', 'revision-delete', 'upload')),
  `revision_id` integer,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `consumed_at` integer,
  `revoked_at` integer,
  CHECK ((`action` IN ('restore', 'revision-delete') AND `revision_id` IS NOT NULL AND `revision_id` > 0) OR (`action` NOT IN ('restore', 'revision-delete') AND `revision_id` IS NULL)),
  CHECK (`expires_at` > `created_at` AND `expires_at` <= `created_at` + 600000)
);
--> statement-breakpoint
CREATE INDEX `agent_article_approvals_owner_idx` ON `agent_article_approvals` (`owner_id`, `created_at`);
--> statement-breakpoint
INSERT INTO `agent_api_keys` SELECT * FROM `__expiry_agent_api_keys`;
--> statement-breakpoint
INSERT INTO `agent_pairings` SELECT * FROM `__expiry_agent_pairings`;
--> statement-breakpoint
INSERT INTO `agent_article_provenance` SELECT * FROM `__expiry_agent_article_provenance`;
--> statement-breakpoint
INSERT INTO `agent_article_approvals` SELECT * FROM `__expiry_agent_article_approvals`;
--> statement-breakpoint
DROP TABLE `__expiry_agent_pairings`;
--> statement-breakpoint
DROP TABLE `__expiry_agent_article_provenance`;
--> statement-breakpoint
DROP TABLE `__expiry_agent_article_approvals`;
--> statement-breakpoint
DROP TABLE `__expiry_agent_api_keys`;

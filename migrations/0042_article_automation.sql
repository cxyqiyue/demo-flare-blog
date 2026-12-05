CREATE TABLE `agent_automation_policy` (
  `id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
  `mode` text NOT NULL CHECK (`mode` IN ('off', 'api', 'mcp', 'skill')),
  `generation` integer NOT NULL CHECK (`generation` >= 0)
);
--> statement-breakpoint
INSERT INTO `agent_automation_policy` (`id`, `mode`, `generation`) VALUES (1, 'off', 0);
--> statement-breakpoint
CREATE TABLE `agent_automation_bindings` (
  `kind` text NOT NULL CHECK (`kind` IN ('key', 'pairing')),
  `id` text NOT NULL,
  `mode` text NOT NULL CHECK (`mode` IN ('api', 'mcp', 'skill')),
  `generation` integer NOT NULL CHECK (`generation` >= 0),
  `created_at` integer NOT NULL,
  PRIMARY KEY (`kind`, `id`)
);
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

CREATE TABLE `agent_connection_cancellations` (
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `request_id` text NOT NULL,
  `cancelled_at` integer NOT NULL,
  PRIMARY KEY (`owner_id`, `request_id`)
);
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
  `expires_at` integer NOT NULL,
  `revoked_at` integer,
  `last_used_at` integer,
  CHECK (`expires_at` > `created_at` AND `expires_at` <= `created_at` + 7776000000)
);
--> statement-breakpoint
CREATE INDEX `agent_api_keys_owner_idx` ON `agent_api_keys` (`owner_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_api_keys_receipt_idx` ON `agent_api_keys` (`owner_id`, `request_id`);
--> statement-breakpoint
CREATE TABLE `agent_pairings` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `name` text NOT NULL,
  `code_hash` text NOT NULL,
  `scopes` text NOT NULL,
  `lifetime_days` integer NOT NULL CHECK (`lifetime_days` BETWEEN 1 AND 90),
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

DROP INDEX `search_engines_default_unique`;
--> statement-breakpoint
CREATE INDEX `search_engines_owner_default_idx` ON `search_engines` (`owner_id`, `is_default`, `sort_order`);
--> statement-breakpoint
CREATE UNIQUE INDEX `search_engines_default_owner_unique` ON `search_engines` (`owner_id`) WHERE `owner_id` IS NOT NULL AND `is_default` = 1;
--> statement-breakpoint
CREATE UNIQUE INDEX `search_engines_default_legacy_unique` ON `search_engines` (`is_default`) WHERE `owner_id` IS NULL AND `is_default` = 1;

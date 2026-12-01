ALTER TABLE system_config ADD COLUMN version integer NOT NULL DEFAULT 0;
ALTER TABLE system_config ADD COLUMN cdn_purge_generation integer NOT NULL DEFAULT 0;
ALTER TABLE system_config ADD COLUMN cdn_purge_completed_generation integer NOT NULL DEFAULT 0;
-- Fail closed if legacy duplicate rows exist; never silently discard configuration.
CREATE UNIQUE INDEX system_config_singleton_idx ON system_config ((1));

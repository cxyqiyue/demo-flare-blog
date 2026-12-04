-- Provider-aware references, stable legacy scans, and durable deletion tombstones.
ALTER TABLE media ADD COLUMN provider_identity text;
CREATE TABLE media_references (
  source_type text NOT NULL, source_id text NOT NULL,
  provider text NOT NULL, key text NOT NULL, url_key text,
  PRIMARY KEY (source_type, source_id, provider, key)
);
CREATE INDEX media_references_identity_idx ON media_references(provider, key);
CREATE INDEX media_references_url_idx ON media_references(url_key);
CREATE TABLE media_reference_sources (
  source_type text NOT NULL, source_id text NOT NULL, strings_json text NOT NULL,
  checked_epoch integer NOT NULL DEFAULT -1,
  PRIMARY KEY (source_type, source_id)
);
CREATE TABLE media_reference_state (
  id integer PRIMARY KEY NOT NULL, source_epoch integer NOT NULL DEFAULT 0,
  scanned_epoch integer NOT NULL DEFAULT -1
);
INSERT INTO media_reference_state(id) VALUES (1);
CREATE TABLE media_deletion_ledger (
  provider text NOT NULL, key text NOT NULL, object_key text NOT NULL,
  url text NOT NULL, url_key text,
  operation text NOT NULL DEFAULT 'delete', state text NOT NULL DEFAULT 'pending',
  version text, remote_identity text, media_id integer,
  message_id text, target_key text, target_url text,
  attempts integer NOT NULL DEFAULT 0, last_error text,
  PRIMARY KEY (provider, key)
);
CREATE INDEX media_deletion_ledger_url_idx ON media_deletion_ledger(url_key);
CREATE INDEX media_deletion_ledger_message_idx ON media_deletion_ledger(provider, message_id);

-- Completed tombstones are intentional: old clients/restores cannot re-add a dead URL.
CREATE TRIGGER media_references_delete_guard BEFORE INSERT ON media_references
WHEN EXISTS (
  SELECT 1 FROM media_deletion_ledger AS tombstone WHERE
    (tombstone.provider = NEW.provider AND (
      tombstone.key = NEW.key OR (tombstone.provider = 'discord' AND
        tombstone.key = substr(NEW.key, 1, instr(NEW.key || ':', ':') - 1))
    )) OR (tombstone.provider = 'telegram' AND NEW.provider = '__telegram_message' AND tombstone.message_id = NEW.key)
      OR (tombstone.url_key IS NOT NULL AND tombstone.url_key = NEW.url_key)
)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_post_write_guard_insert BEFORE INSERT ON posts
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.content_json) THEN NEW.content_json ELSE json_quote(NEW.content_json) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(CASE WHEN json_valid(NEW.public_content_json) THEN NEW.public_content_json ELSE json_quote(NEW.public_content_json) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(CASE WHEN json_valid(NEW.public_snapshot_json) THEN NEW.public_snapshot_json ELSE json_quote(NEW.public_snapshot_json) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.title)) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.summary)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'post' AND checked.source_id = (CAST(NEW.id AS text)) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  )
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_post_epoch_insert AFTER INSERT ON posts
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_post_write_guard_update BEFORE UPDATE OF content_json, public_content_json, public_snapshot_json, title, summary ON posts
WHEN (NEW.content_json IS NOT OLD.content_json OR NEW.public_content_json IS NOT OLD.public_content_json OR NEW.public_snapshot_json IS NOT OLD.public_snapshot_json OR NEW.title IS NOT OLD.title OR NEW.summary IS NOT OLD.summary) AND (EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.content_json) THEN NEW.content_json ELSE json_quote(NEW.content_json) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(CASE WHEN json_valid(NEW.public_content_json) THEN NEW.public_content_json ELSE json_quote(NEW.public_content_json) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(CASE WHEN json_valid(NEW.public_snapshot_json) THEN NEW.public_snapshot_json ELSE json_quote(NEW.public_snapshot_json) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.title)) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.summary)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'post' AND checked.source_id = (CAST(NEW.id AS text)) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  ))
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_post_epoch_update AFTER UPDATE OF content_json, public_content_json, public_snapshot_json, title, summary ON posts
WHEN NEW.content_json IS NOT OLD.content_json OR NEW.public_content_json IS NOT OLD.public_content_json OR NEW.public_snapshot_json IS NOT OLD.public_snapshot_json OR NEW.title IS NOT OLD.title OR NEW.summary IS NOT OLD.summary
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_post_epoch_delete AFTER DELETE ON posts
BEGIN
  UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1;
  DELETE FROM media_references WHERE source_type = 'post' AND source_id = (CAST(OLD.id AS text));
  DELETE FROM media_reference_sources WHERE source_type = 'post' AND source_id = (CAST(OLD.id AS text));
END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_revision_write_guard_insert BEFORE INSERT ON post_revisions
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.snapshot_json) THEN NEW.snapshot_json ELSE json_quote(NEW.snapshot_json) END) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'revision' AND checked.source_id = (CAST(NEW.post_id AS text) || ':' || NEW.snapshot_hash || ':' || NEW.reason) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  )
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_revision_epoch_insert AFTER INSERT ON post_revisions
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_revision_write_guard_update BEFORE UPDATE OF snapshot_json ON post_revisions
WHEN (NEW.snapshot_json IS NOT OLD.snapshot_json) AND (EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.snapshot_json) THEN NEW.snapshot_json ELSE json_quote(NEW.snapshot_json) END) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'revision' AND checked.source_id = (CAST(NEW.post_id AS text) || ':' || NEW.snapshot_hash || ':' || NEW.reason) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  ))
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_revision_epoch_update AFTER UPDATE OF snapshot_json ON post_revisions
WHEN NEW.snapshot_json IS NOT OLD.snapshot_json
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_revision_epoch_delete AFTER DELETE ON post_revisions
BEGIN
  UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1;
  DELETE FROM media_references WHERE source_type = 'revision' AND source_id = (CAST(OLD.post_id AS text) || ':' || OLD.snapshot_hash || ':' || OLD.reason) AND (NOT EXISTS (SELECT 1 FROM post_revisions WHERE post_id = OLD.post_id AND snapshot_hash = OLD.snapshot_hash AND reason = OLD.reason));
  DELETE FROM media_reference_sources WHERE source_type = 'revision' AND source_id = (CAST(OLD.post_id AS text) || ':' || OLD.snapshot_hash || ':' || OLD.reason) AND (NOT EXISTS (SELECT 1 FROM post_revisions WHERE post_id = OLD.post_id AND snapshot_hash = OLD.snapshot_hash AND reason = OLD.reason));
END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_moment_write_guard_insert BEFORE INSERT ON moments
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.content) THEN NEW.content ELSE json_quote(NEW.content) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(CASE WHEN json_valid(NEW.images) THEN NEW.images ELSE json_quote(NEW.images) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.video_url)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'moment' AND checked.source_id = (CAST(NEW.id AS text)) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  )
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_moment_epoch_insert AFTER INSERT ON moments
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_moment_write_guard_update BEFORE UPDATE OF content, images, video_url ON moments
WHEN (NEW.content IS NOT OLD.content OR NEW.images IS NOT OLD.images OR NEW.video_url IS NOT OLD.video_url) AND (EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.content) THEN NEW.content ELSE json_quote(NEW.content) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(CASE WHEN json_valid(NEW.images) THEN NEW.images ELSE json_quote(NEW.images) END) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.video_url)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'moment' AND checked.source_id = (CAST(NEW.id AS text)) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  ))
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_moment_epoch_update AFTER UPDATE OF content, images, video_url ON moments
WHEN NEW.content IS NOT OLD.content OR NEW.images IS NOT OLD.images OR NEW.video_url IS NOT OLD.video_url
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_moment_epoch_delete AFTER DELETE ON moments
BEGIN
  UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1;
  DELETE FROM media_references WHERE source_type = 'moment' AND source_id = (CAST(OLD.id AS text));
  DELETE FROM media_reference_sources WHERE source_type = 'moment' AND source_id = (CAST(OLD.id AS text));
END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_config_write_guard_insert BEFORE INSERT ON system_config
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.config_json) THEN NEW.config_json ELSE json_quote(NEW.config_json) END) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'config' AND checked.source_id = ('global') AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  )
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_config_epoch_insert AFTER INSERT ON system_config
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_config_write_guard_update BEFORE UPDATE OF config_json ON system_config
WHEN (NEW.config_json IS NOT OLD.config_json) AND (EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(CASE WHEN json_valid(NEW.config_json) THEN NEW.config_json ELSE json_quote(NEW.config_json) END) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'config' AND checked.source_id = ('global') AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  ))
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_config_epoch_update AFTER UPDATE OF config_json ON system_config
WHEN NEW.config_json IS NOT OLD.config_json
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_config_epoch_delete AFTER DELETE ON system_config
BEGIN
  UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1;
  DELETE FROM media_references WHERE source_type = 'config' AND source_id = ('global');
  DELETE FROM media_reference_sources WHERE source_type = 'config' AND source_id = ('global');
END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_avatar_write_guard_insert BEFORE INSERT ON user
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(json_quote(NEW.image)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type IN ('avatar', 'avatar-proposal') AND checked.source_id = (NEW.id) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  )
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_avatar_epoch_insert AFTER INSERT ON user
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_avatar_write_guard_update BEFORE UPDATE OF image ON user
WHEN (NEW.image IS NOT OLD.image) AND (EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(json_quote(NEW.image)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type IN ('avatar', 'avatar-proposal') AND checked.source_id = (NEW.id) AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  ))
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_avatar_epoch_update AFTER UPDATE OF image ON user
WHEN NEW.image IS NOT OLD.image
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_avatar_epoch_delete AFTER DELETE ON user
BEGIN
  UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1;
  DELETE FROM media_references WHERE source_type = 'avatar' AND source_id = (OLD.id);
  DELETE FROM media_reference_sources WHERE source_type = 'avatar' AND source_id = (OLD.id);
  DELETE FROM media_references WHERE source_type = 'avatar-proposal' AND source_id = OLD.id;
  DELETE FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = OLD.id;
END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_about_write_guard_insert BEFORE INSERT ON about_article
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(json_quote(NEW.title)) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.markdown)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'about' AND checked.source_id = ('global') AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  )
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_about_epoch_insert AFTER INSERT ON about_article
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reject an old writer only when its changed reference-bearing strings bypass validation.
CREATE TRIGGER media_about_write_guard_update BEFORE UPDATE OF title, markdown ON about_article
WHEN (NEW.title IS NOT OLD.title OR NEW.markdown IS NOT OLD.markdown) AND (EXISTS (SELECT 1 FROM media_deletion_ledger) AND EXISTS (
    SELECT 1 FROM (SELECT value FROM json_tree(json_quote(NEW.title)) WHERE type = 'text'
    UNION ALL SELECT value FROM json_tree(json_quote(NEW.markdown)) WHERE type = 'text') AS source
    WHERE (instr(source.value, '/') > 0 OR instr(source.value, char(92)) > 0 OR instr(source.value, '&') > 0 OR instr(source.value, '%') > 0)
      AND NOT EXISTS (SELECT 1 FROM media_reference_sources AS checked, json_each(checked.strings_json) AS allowed
        WHERE checked.source_type = 'about' AND checked.source_id = ('global') AND allowed.value = source.value
          AND (checked.source_type = 'avatar-proposal' OR checked.checked_epoch = (SELECT source_epoch FROM media_reference_state WHERE id = 1)))
  ))
BEGIN SELECT RAISE(ABORT, 'MEDIA_REFERENCE_WRITE_REQUIRED'); END;

CREATE TRIGGER media_about_epoch_update AFTER UPDATE OF title, markdown ON about_article
WHEN NEW.title IS NOT OLD.title OR NEW.markdown IS NOT OLD.markdown
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_about_epoch_delete AFTER DELETE ON about_article
BEGIN
  UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1;
  DELETE FROM media_references WHERE source_type = 'about' AND source_id = ('global');
  DELETE FROM media_reference_sources WHERE source_type = 'about' AND source_id = ('global');
END;

-- Auth proposal pins transfer on both account creation and avatar updates.
CREATE TRIGGER media_avatar_proposal_commit AFTER UPDATE OF image ON user
WHEN NEW.image IS NOT OLD.image AND EXISTS (
  SELECT 1 FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = NEW.id
)
BEGIN
  DELETE FROM media_references WHERE source_type = 'avatar' AND source_id = NEW.id;
  INSERT INTO media_references(source_type, source_id, provider, key, url_key)
    SELECT 'avatar', source_id, provider, key, url_key FROM media_references
      WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
  DELETE FROM media_reference_sources WHERE source_type = 'avatar' AND source_id = NEW.id;
  INSERT INTO media_reference_sources(source_type, source_id, strings_json, checked_epoch)
    SELECT 'avatar', source_id, strings_json, -1 FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
  DELETE FROM media_references WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
  DELETE FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
END;

CREATE TRIGGER media_avatar_proposal_insert AFTER INSERT ON user
WHEN EXISTS (SELECT 1 FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = NEW.id)
BEGIN
  DELETE FROM media_references WHERE source_type = 'avatar' AND source_id = NEW.id;
  INSERT INTO media_references(source_type, source_id, provider, key, url_key)
    SELECT 'avatar', source_id, provider, key, url_key FROM media_references
      WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
  DELETE FROM media_reference_sources WHERE source_type = 'avatar' AND source_id = NEW.id;
  INSERT INTO media_reference_sources(source_type, source_id, strings_json, checked_epoch)
    SELECT 'avatar', source_id, strings_json, -1 FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
  DELETE FROM media_references WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
  DELETE FROM media_reference_sources WHERE source_type = 'avatar-proposal' AND source_id = NEW.id;
END;

-- Proposal callbacks commit separately. Any new/changed pin invalidates in-flight scans.
CREATE TRIGGER media_proposal_epoch_insert AFTER INSERT ON media_reference_sources WHEN NEW.source_type = 'avatar-proposal'
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_proposal_epoch_update AFTER UPDATE ON media_reference_sources WHEN NEW.source_type = 'avatar-proposal'
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_proposal_epoch_delete AFTER DELETE ON media_reference_sources WHEN OLD.source_type = 'avatar-proposal'
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Alias/relation changes also invalidate a scan taken before those changes.
CREATE TRIGGER media_alias_epoch_insert AFTER INSERT ON media
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_alias_epoch_update AFTER UPDATE OF provider, key, url ON media
WHEN NEW.provider IS NOT OLD.provider OR NEW.key IS NOT OLD.key OR NEW.url IS NOT OLD.url
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_alias_epoch_delete AFTER DELETE ON media
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_relation_epoch_insert AFTER INSERT ON post_media
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_relation_epoch_delete AFTER DELETE ON post_media
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

CREATE TRIGGER media_row_tombstone_insert BEFORE INSERT ON media
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger AS tombstone WHERE
  (tombstone.provider = (CASE WHEN NEW.provider = 'r2-native' THEN 'r2' ELSE NEW.provider END) AND (
    tombstone.key = (CASE WHEN NEW.provider = 'telegram' THEN substr(NEW.key, instr(NEW.key, ':') + 1) WHEN NEW.provider = 'webdav' THEN trim(NEW.key, '/') WHEN NEW.provider = 'discord' THEN CASE WHEN instr(NEW.key, ':') = 0 THEN ltrim(NEW.key, '0') ELSE ltrim(substr(NEW.key, 1, instr(NEW.key, ':') - 1), '0') END ELSE NEW.key END)
    OR (NEW.provider = 'telegram' AND tombstone.message_id = ltrim(replace(substr(NEW.key, 1, instr(NEW.key, ':') - 1), 'telegram/', ''), '0'))
  )) OR tombstone.url = NEW.url
)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;

CREATE TRIGGER media_row_tombstone_update BEFORE UPDATE OF key, provider, url ON media
WHEN EXISTS (SELECT 1 FROM media_deletion_ledger AS tombstone WHERE
  (tombstone.provider = (CASE WHEN NEW.provider = 'r2-native' THEN 'r2' ELSE NEW.provider END) AND (
    tombstone.key = (CASE WHEN NEW.provider = 'telegram' THEN substr(NEW.key, instr(NEW.key, ':') + 1) WHEN NEW.provider = 'webdav' THEN trim(NEW.key, '/') WHEN NEW.provider = 'discord' THEN CASE WHEN instr(NEW.key, ':') = 0 THEN ltrim(NEW.key, '0') ELSE ltrim(substr(NEW.key, 1, instr(NEW.key, ':') - 1), '0') END ELSE NEW.key END)
    OR (NEW.provider = 'telegram' AND tombstone.message_id = ltrim(replace(substr(NEW.key, 1, instr(NEW.key, ':') - 1), 'telegram/', ''), '0'))
  )) OR tombstone.url = NEW.url
)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;

CREATE TRIGGER media_relation_write_guard BEFORE INSERT ON post_media
WHEN EXISTS (SELECT 1 FROM media JOIN media_deletion_ledger AS tombstone
  ON tombstone.media_id = media.id AND tombstone.object_key = media.key WHERE media.id = NEW.media_id)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;
CREATE TRIGGER media_relation_update_guard BEFORE UPDATE OF media_id, post_id ON post_media
WHEN EXISTS (SELECT 1 FROM media JOIN media_deletion_ledger AS tombstone
  ON tombstone.media_id = media.id AND tombstone.object_key = media.key WHERE media.id = NEW.media_id)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;
CREATE TRIGGER media_relation_epoch_update AFTER UPDATE ON post_media
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;

-- Reserved import receipts pin comment-only assets while remote copies are in flight.
CREATE TRIGGER media_import_epoch_insert AFTER INSERT ON task_progress WHEN NEW.type = 'import-checkpoint'
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_import_epoch_update AFTER UPDATE ON task_progress WHEN NEW.type = 'import-checkpoint' OR OLD.type = 'import-checkpoint'
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_import_epoch_delete AFTER DELETE ON task_progress WHEN OLD.type = 'import-checkpoint'
BEGIN UPDATE media_reference_state SET source_epoch = source_epoch + 1 WHERE id = 1; END;
CREATE TRIGGER media_import_write_guard_insert BEFORE INSERT ON task_progress
WHEN NEW.type = 'import-checkpoint' AND json_valid(NEW.progress_json)
  AND json_extract(NEW.progress_json, '$.phase') IN ('reserved', 'committing')
  AND EXISTS (SELECT 1 FROM json_each(NEW.progress_json, '$.mediaKeys') AS candidate
    JOIN media_deletion_ledger AS tombstone ON tombstone.provider = 'r2' AND tombstone.key = candidate.value)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;
CREATE TRIGGER media_import_write_guard_update BEFORE UPDATE OF type, progress_json ON task_progress
WHEN NEW.type = 'import-checkpoint' AND json_valid(NEW.progress_json)
  AND json_extract(NEW.progress_json, '$.phase') IN ('reserved', 'committing')
  AND EXISTS (SELECT 1 FROM json_each(NEW.progress_json, '$.mediaKeys') AS candidate
    JOIN media_deletion_ledger AS tombstone ON tombstone.provider = 'r2' AND tombstone.key = candidate.value)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;
CREATE TRIGGER media_row_scope_guard BEFORE UPDATE OF provider_identity ON media
WHEN NEW.provider_identity IS NOT OLD.provider_identity AND EXISTS (
  SELECT 1 FROM media_deletion_ledger WHERE media_id = OLD.id AND object_key = OLD.key)
BEGIN SELECT RAISE(ABORT, 'MEDIA_DELETE_RESERVED'); END;

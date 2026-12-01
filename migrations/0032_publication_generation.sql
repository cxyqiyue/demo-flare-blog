-- Status transitions and explicit publications invalidate older asynchronous work.
-- Preserve existing snapshots; a NULL snapshot never authorizes an editable-body fallback.
ALTER TABLE posts ADD COLUMN publication_generation integer NOT NULL DEFAULT 0;

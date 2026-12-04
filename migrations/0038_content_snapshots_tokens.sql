-- Freeze the externally visible publication independently from ongoing edits.
ALTER TABLE posts ADD COLUMN save_token text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE moments ADD COLUMN save_token text NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE posts SET save_token = lower(hex(randomblob(16)));
--> statement-breakpoint
UPDATE moments SET save_token = lower(hex(randomblob(16)));
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN public_slug text;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN public_snapshot_json text;
--> statement-breakpoint
CREATE TABLE public_post_tags (
  post_id integer NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id integer NOT NULL,
  name text NOT NULL,
  created_at integer NOT NULL,
  PRIMARY KEY (post_id, tag_id)
);
--> statement-breakpoint
CREATE INDEX public_post_tags_name_idx ON public_post_tags(name);
--> statement-breakpoint
CREATE INDEX public_post_tags_tag_idx ON public_post_tags(tag_id);
--> statement-breakpoint
-- Legacy body is deliberately ONLY the existing public body. The older revision
-- format has no publication-generation proof, so it cannot establish which body
-- was actually live. Never promote content_json here.
UPDATE posts SET public_slug = slug,
  public_snapshot_json = json_object(
    'version', 1, 'title', title, 'summary', summary, 'slug', slug,
    'readTimeInMinutes', read_time_in_minutes, 'publishedAt', published_at,
    'updatedAt', updated_at, 'contentJson', json(public_content_json),
    'category', json((SELECT json_object('id', c.id, 'name', c.name)
      FROM post_categories pc JOIN categories c ON c.id = pc.public_category_id
      WHERE pc.post_id = posts.id)),
    'tags', json((SELECT COALESCE(json_group_array(json_object(
      'id', t.id, 'name', t.name, 'createdAt', t.created_at)), '[]')
      FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = posts.id)),
    'provenance', json_object('metadata', 'legacy-current-public-behavior',
      'body', CASE WHEN public_content_json IS NULL THEN 'unavailable' ELSE 'legacy-public-content' END)
  ) WHERE status = 'published' OR public_content_json IS NOT NULL;
--> statement-breakpoint
INSERT INTO public_post_tags(post_id, tag_id, name, created_at)
  SELECT pt.post_id, t.id, t.name, t.created_at FROM post_tags pt
  JOIN tags t ON t.id = pt.tag_id JOIN posts p ON p.id = pt.post_id
  WHERE p.public_snapshot_json IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX posts_public_slug_idx ON posts(public_slug) WHERE public_slug IS NOT NULL;
--> statement-breakpoint
-- Keep both slug namespaces reserved, including a live URL whose draft moved.
CREATE TRIGGER posts_reserved_slug_insert BEFORE INSERT ON posts
WHEN EXISTS (SELECT 1 FROM posts p WHERE p.public_slug = NEW.slug OR p.slug = NEW.public_slug)
BEGIN SELECT RAISE(ABORT, 'POST_SLUG_RESERVED'); END;
--> statement-breakpoint
CREATE TRIGGER posts_reserved_slug_update BEFORE UPDATE OF slug, public_slug ON posts
WHEN EXISTS (SELECT 1 FROM posts p WHERE p.id <> NEW.id AND (p.public_slug = NEW.slug OR p.slug = NEW.public_slug))
BEGIN SELECT RAISE(ABORT, 'POST_SLUG_RESERVED'); END;

CREATE TABLE subscription_deliveries (
  content_type text NOT NULL,
  content_id integer NOT NULL,
  content_hash text NOT NULL,
  user_id text NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  email text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  claim_token text,
  claim_until integer,
  attempts integer NOT NULL DEFAULT 0,
  created_at integer NOT NULL DEFAULT (unixepoch()),
  updated_at integer NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (content_type, content_id, content_hash, user_id)
);

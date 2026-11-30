ALTER TABLE announcements ADD COLUMN send_started_at integer;
ALTER TABLE announcements ADD COLUMN recipients_initialized integer NOT NULL DEFAULT 0;
ALTER TABLE announcements ADD COLUMN send_claim_token text;
ALTER TABLE announcements ADD COLUMN send_claim_until integer;
UPDATE announcements SET recipients_initialized = 1, send_started_at = sent_at WHERE status = 'sent';

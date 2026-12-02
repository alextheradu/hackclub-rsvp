ALTER TABLE events ADD COLUMN theme jsonb NOT NULL DEFAULT '{}'::jsonb;

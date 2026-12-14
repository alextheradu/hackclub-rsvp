-- Custom RSVP questions per event, and each RSVP's answers keyed by question id.
ALTER TABLE events ADD COLUMN questions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE rsvps ADD COLUMN answers jsonb NOT NULL DEFAULT '{}'::jsonb;

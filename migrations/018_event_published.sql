-- Events start as private drafts: the public page, API and Slack unfurls 404
-- until an organizer publishes. NULL means draft. Events that existed before
-- this migration were already public, so they stay published.
ALTER TABLE events ADD COLUMN published_at timestamptz;
UPDATE events SET published_at = created_at;

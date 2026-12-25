-- The public RSS feed at /api/v1/feed.xml reads the newest changes across
-- every event, without a key, so it must not scan the whole table.
CREATE INDEX rsvps_status_changed_idx ON rsvps (status_changed_at DESC, id DESC);

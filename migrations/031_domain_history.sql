-- Who added the domain, for a limit per person.
ALTER TABLE custom_domains ADD COLUMN created_by bigint REFERENCES users (id) ON DELETE SET NULL;
-- A deleted event's domains stay as history: they may still point here, so the
-- next organizer to claim one has to show it's theirs.
ALTER TABLE custom_domains ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE custom_domains DROP CONSTRAINT custom_domains_event_id_fkey;
ALTER TABLE custom_domains ADD CONSTRAINT custom_domains_event_id_fkey
    FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE SET NULL;

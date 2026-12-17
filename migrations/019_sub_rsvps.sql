-- Sub-RSVPs: an event can sit under a top-level YSWS, at
-- ysws.hackclub.rsvp/<sub slug>. NULL parent_id means a normal top-level event.
ALTER TABLE events
    ADD COLUMN parent_id bigint,
    -- Set on the parent: its sub-RSVPs only take people who RSVPed to it.
    ADD COLUMN subs_require_parent boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT events_parent_not_self CHECK (parent_id <> id),
    ADD CONSTRAINT events_id_org_key UNIQUE (id, org_id);

-- Organizers come from the org, so a sub-RSVP must be in its parent's org.
-- No ON DELETE CASCADE: deleting a parent that still has sub-RSVPs fails
-- instead of silently taking them (and their uploaded files) with it.
ALTER TABLE events
    ADD CONSTRAINT events_parent_fkey
    FOREIGN KEY (parent_id, org_id) REFERENCES events (id, org_id);

-- Top-level slugs stay unique across the site. A sub-RSVP's slug only has to
-- be unique under its parent, so every YSWS can have its own "kickoff".
ALTER TABLE events DROP CONSTRAINT events_slug_key;
CREATE UNIQUE INDEX events_slug_key ON events (slug) WHERE parent_id IS NULL;
-- Also serves "list this parent's sub-RSVPs".
CREATE UNIQUE INDEX events_parent_slug_key ON events (parent_id, slug)
    WHERE parent_id IS NOT NULL;

-- Co-organizers are added to one event, not a whole org: 022's org_invites was
-- never used. event_managers is who can manage an event: everyone in its org
-- (role 'admin' is a site admin who joined from the admin panel), plus people
-- added to the event or to its program (src/lib/event-organizers.ts).
DROP TABLE org_invites;

CREATE TABLE event_organizers (
    event_id BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, user_id)
);
CREATE INDEX event_organizers_user_id_idx ON event_organizers (user_id);

CREATE TABLE event_invites (
    id BIGSERIAL PRIMARY KEY,
    event_id BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    invited_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX event_invites_event_email ON event_invites (event_id, lower(email));

CREATE VIEW event_managers AS
    SELECT e.id AS event_id, m.user_id, m.role
    FROM events e
    JOIN org_members m ON m.org_id = e.org_id
    UNION
    SELECT e.id, o.user_id, 'owner'
    FROM event_organizers o
    JOIN events e ON e.id = o.event_id OR e.parent_id = o.event_id;

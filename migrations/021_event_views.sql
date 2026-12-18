-- Who looked at an event's public page: one row per visitor per day, so a
-- refresh isn't a second view. visitor is a hash salted with the day (see
-- src/lib/views.ts); no IP address or user id is stored, and the same person
-- can't be followed from one day to the next.
CREATE TABLE event_views (
    event_id BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    visitor TEXT NOT NULL,
    PRIMARY KEY (event_id, day, visitor)
);

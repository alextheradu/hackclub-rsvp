-- When an organizer wants RSVPs to open or close at a set time. NULL means no
-- set time: open from publishing, closed by the event's own dates.
ALTER TABLE events
    ADD COLUMN rsvps_open_at timestamptz,
    ADD COLUMN rsvps_close_at timestamptz,
    ADD CONSTRAINT events_rsvp_window CHECK (rsvps_close_at > rsvps_open_at);

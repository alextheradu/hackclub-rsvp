-- Post-event feedback: off unless the organizer turns it on per event.
ALTER TABLE events ADD COLUMN feedback_enabled BOOLEAN NOT NULL DEFAULT false;

-- One answer per RSVP; answering again overwrites it.
CREATE TABLE feedback (
    rsvp_id BIGINT PRIMARY KEY REFERENCES rsvps(id) ON DELETE CASCADE,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT CHECK (char_length(comment) <= 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

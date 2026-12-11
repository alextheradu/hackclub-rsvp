-- Draft YSWS programs often have no start date yet. IRL events still need one.
ALTER TABLE events
    ALTER COLUMN starts_at DROP NOT NULL,
    ADD CONSTRAINT events_irl_needs_start CHECK (kind <> 'irl' OR starts_at IS NOT NULL);

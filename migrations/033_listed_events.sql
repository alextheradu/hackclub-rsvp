-- Whether an event is in the public list. Off, so nothing shows up there until
-- an organizer says so.
ALTER TABLE events ADD COLUMN listed boolean NOT NULL DEFAULT false;

-- Keys that act as a person instead of belonging to one event. They work on
-- every event that person manages, checked on each request, so losing access
-- to an event is enough to cut the key off from it. New keys are all of this
-- kind; keys made for one event before this keep working.
ALTER TABLE api_keys ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE api_keys ADD COLUMN user_id bigint REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE api_keys ADD COLUMN read_only boolean NOT NULL DEFAULT false;
ALTER TABLE api_keys ADD CONSTRAINT api_keys_one_owner
    CHECK ((event_id IS NULL) <> (user_id IS NULL));

CREATE INDEX api_keys_user_idx ON api_keys (user_id);

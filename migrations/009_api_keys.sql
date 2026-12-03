CREATE TABLE api_keys (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id bigint NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    name text NOT NULL,
    -- sha256 of the key. The key itself is shown once and never stored.
    key_hash text NOT NULL UNIQUE,
    -- First characters of the key, so organizers can tell keys apart.
    prefix text NOT NULL,
    created_by bigint REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    revoked_at timestamptz
);

CREATE INDEX api_keys_event_idx ON api_keys (event_id);

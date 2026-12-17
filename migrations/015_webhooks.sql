-- Organizer webhook endpoints, one event each. Deliveries go through the
-- outbox on the new 'webhook' channel, so they get the same retries.
CREATE TABLE webhook_endpoints (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id bigint NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    url text NOT NULL,
    -- Kept, not hashed: every delivery is signed with it. Shown to the
    -- organizer once, when the endpoint is created.
    secret text NOT NULL,
    created_by bigint REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz
);

CREATE INDEX webhook_endpoints_event_idx ON webhook_endpoints (event_id)
    WHERE revoked_at IS NULL;

ALTER TABLE outbox DROP CONSTRAINT outbox_channel_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_channel_check
    CHECK (channel IN ('email', 'slack', 'webhook'));

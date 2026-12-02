import { q, sql, type Queryable } from "@/lib/db";

export type ChannelInviteScope =
  | { rsvpId: number }
  | { eventId: number }
  | { all: true };

// Queues a Slack channel invite for every confirmed RSVP in scope whose event
// has a channel. The dedupe key includes the channel, so:
// - RSVPs from before this existed (or from before the channel was set) get
//   invited by the next backfill, and
// - changing the channel invites everyone again to the new one,
// while running it repeatedly queues nothing new. Outbox rows are never
// deleted, which is what keeps the startup sweep idempotent.
export async function queueChannelInvites(
  db: Queryable,
  scope: ChannelInviteScope,
): Promise<number> {
  const rsvpId = "rsvpId" in scope ? scope.rsvpId : null;
  const eventId = "eventId" in scope ? scope.eventId : null;
  return q(db).exec(sql`
    INSERT INTO outbox (channel, kind, payload, dedupe_key)
    SELECT 'slack', 'channel_invite',
           jsonb_build_object('rsvpId', r.id, 'channelId', e.slack_channel_id),
           'channel_invite:' || r.id || ':' || e.slack_channel_id
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    JOIN users u ON u.id = r.user_id
    WHERE r.status = 'confirmed'
      AND e.slack_channel_id IS NOT NULL
      AND e.cancelled_at IS NULL
      AND u.slack_id IS NOT NULL
      AND (${rsvpId}::bigint IS NULL OR r.id = ${rsvpId}::bigint)
      AND (${eventId}::bigint IS NULL OR e.id = ${eventId}::bigint)
    ORDER BY r.id
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
}

// "Invite everyone" button: retries this event's dead invites for its current
// channel (e.g. ones that died with missing_scope or not_in_channel before the
// bot was set up) and queues any that are missing. Already-sent invites are
// left alone so people who left the channel aren't pulled back in.
export async function reinviteEvent(
  db: Queryable,
  eventId: number,
): Promise<number> {
  const retried = await q(db).exec(sql`
    UPDATE outbox o
    SET status = 'pending', attempts = 0, last_error = NULL, run_after = now()
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    WHERE o.kind = 'channel_invite'
      AND o.status = 'failed'
      AND o.dedupe_key = 'channel_invite:' || r.id || ':' || e.slack_channel_id
      AND e.id = ${eventId}
      AND e.cancelled_at IS NULL
      AND r.status = 'confirmed'`);
  const queued = await queueChannelInvites(db, { eventId });
  return retried + queued;
}

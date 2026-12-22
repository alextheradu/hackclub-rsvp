import { q, sql } from "@/lib/db";

export async function queueReminders(): Promise<number> {
  return q().exec(sql`
        INSERT INTO outbox (channel, kind, payload, dedupe_key)
        SELECT c.channel, 'event_reminder', json_build_object('rsvpId', r.id), c.key_prefix || r.id
        FROM rsvps r
        JOIN events e ON e.id = r.event_id
        CROSS JOIN (VALUES ('email', 'event_reminder:'), ('slack', 'slack:event_reminder:'))
          AS c(channel, key_prefix)
        WHERE r.status = 'confirmed'
          AND e.cancelled_at IS NULL
          AND e.starts_at > now()
          AND e.starts_at < now() + interval '24 hours'
          AND r.status_changed_at < e.starts_at - interval '24 hours'
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
  // i genuinely hate gh copilto so fming much AHHAHHGHGHHHAHH it keeps trying to write bs into this sql query tspmo SOB
}

// Once per confirmed RSVP, after an event with feedback turned on ends. An
// event without an end time counts as over 3 hours after it starts, except a
// YSWS, which is still running (isOpenEnded in rsvp-window.ts). Events
// that ended more than 2 days ago are skipped, so turning feedback on late
// doesn't message people about something long past.
export async function queueFeedbackRequests(): Promise<number> {
  return q().exec(sql`
    INSERT INTO outbox (channel, kind, payload, dedupe_key)
    SELECT c.channel, 'feedback_request', json_build_object('rsvpId', r.id),
           'feedback_request:' || c.channel || ':' || r.id
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    CROSS JOIN (VALUES ('email'), ('slack')) AS c(channel)
    CROSS JOIN LATERAL (
      SELECT coalesce(e.ends_at, e.starts_at + interval '3 hours') AS ended_at
    ) x
    WHERE r.status = 'confirmed'
      AND e.feedback_enabled
      AND e.cancelled_at IS NULL
      AND (e.kind = 'irl' OR e.parent_id IS NOT NULL OR e.ends_at IS NOT NULL)
      AND x.ended_at <= now()
      AND x.ended_at > now() - interval '2 days'
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
}

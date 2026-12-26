import { getPool, q, sql, type Queryable } from "@/lib/db";

// Everyone who signed up for the platform (markSignedUp) or organizes (anyone
// in an org or added to an event) is invited once to the organizer channel.
// Attendees who only RSVP are not. The channel is captured in the job so a
// later env change doesn't redirect queued invites.
//
// With a userId it queues just that person (called when they create an org
// and on each login, which catches a Slack ID added later); without one it
// backfills everyone who qualifies, and runs on every startup. Outbox rows are
// never deleted, so the dedupe key keeps each person to a single invite.
export async function inviteOrganizers(
  opts: {
    userId?: number;
    channelId?: string;
    db?: Queryable;
  } = {},
): Promise<number> {
  const channelId = opts.channelId ?? process.env.SLACK_ORGANIZER_CHANNEL_ID;
  if (!channelId) return 0;
  const userId = opts.userId ?? null;
  return q(opts.db ?? getPool()).exec(sql`
    INSERT INTO outbox (channel, kind, payload, dedupe_key)
    SELECT 'slack', 'organizer_invite',
           jsonb_build_object('userId', u.id, 'channelId', ${channelId}::text),
           'organizer_channel:' || u.id
    FROM users u
    WHERE u.slack_id IS NOT NULL
      AND u.banned_at IS NULL
      AND (u.signed_up_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM org_members m WHERE m.user_id = u.id)
        OR EXISTS (SELECT 1 FROM event_organizers o WHERE o.user_id = u.id))
      AND (${userId}::bigint IS NULL OR u.id = ${userId}::bigint)
    ORDER BY u.id
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
}

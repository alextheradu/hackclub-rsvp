import { q, sql } from "@/lib/db";
import { HcaProfile } from "./hca";
import { cancelRsvp } from "./rsvps";
import { fetchSlackProfile } from "./slack";

// Stands in for hca_id until a Slack-only person signs in. Hack Club Auth's
// own ids look like "ident!abc", so the two never collide.
function slackOnlyId(slackId: string): string {
  return `slack:${slackId}`;
}

// For someone RSVPing from Slack who has never signed in. slackId must come
// from a signed Slack request. They can RSVP and get DMs, nothing else.
export async function createSlackOnlyUser(
  slackId: string,
  fetchProfile = fetchSlackProfile,
): Promise<number> {
  const { slackName, avatarUrl } = await fetchProfile(slackId);
  const row = await q().one<{ id: string }>(sql`
    INSERT INTO users (hca_id, slack_id, slack_name, avatar_url)
    VALUES (${slackOnlyId(slackId)}, ${slackId}, ${slackName}, ${avatarUrl})
    ON CONFLICT (hca_id) DO UPDATE SET updated_at = now()
    RETURNING id`);
  return Number(row.id);
}

// Hands a Slack-only person's RSVPs (and any ban) to their real account. Both
// ids must come from Hack Club Auth. Every step can be repeated, so a failure
// halfway is finished by the next sign-in.
export async function claimSlackOnlyUser(
  hcaId: string,
  slackId: string | null | undefined,
): Promise<void> {
  if (!slackId) return;
  const db = q();
  const claimed = await db.exec(sql`
    UPDATE users SET hca_id = ${hcaId}, updated_at = now()
    WHERE hca_id = ${slackOnlyId(slackId)}
      AND NOT EXISTS (SELECT 1 FROM users WHERE hca_id = ${hcaId})`);
  if (claimed) return;

  // They already had an account, just not one linked to this Slack ID.
  const pair = await db.maybe<{ from: string; to: string }>(sql`
    SELECT s.id AS "from", u.id AS "to" FROM users s
    JOIN users u ON u.hca_id = ${hcaId}
    WHERE s.hca_id = ${slackOnlyId(slackId)}`);
  if (!pair) return;
  const { from, to } = pair;

  // RSVPed to one event as both: a confirmed seat beats a waitlist place.
  await db.exec(sql`
    UPDATE rsvps r SET status = 'cancelled', status_changed_at = now()
    WHERE r.user_id = ${to} AND r.status = 'waitlisted'
      AND EXISTS (SELECT 1 FROM rsvps s
                  WHERE s.event_id = r.event_id AND s.user_id = ${from}
                    AND s.status = 'confirmed')`);
  await db.exec(sql`
    UPDATE rsvps r SET user_id = ${to}
    WHERE r.user_id = ${from}
      AND NOT EXISTS (SELECT 1 FROM rsvps o
                      WHERE o.event_id = r.event_id AND o.user_id = ${to}
                        AND o.status <> 'cancelled')`);
  const doubled = await db.many<{ event_id: string }>(sql`
    SELECT event_id FROM rsvps
    WHERE user_id = ${from} AND status <> 'cancelled'`);
  for (const row of doubled) {
    await cancelRsvp(Number(row.event_id), Number(from));
  }
  await db.exec(sql`UPDATE rsvps SET user_id = ${to} WHERE user_id = ${from}`);
  await db.exec(sql`
    UPDATE users u SET banned_at = COALESCE(u.banned_at, s.banned_at)
    FROM users s WHERE u.id = ${to} AND s.id = ${from}`);
  await db.exec(sql`DELETE FROM users WHERE id = ${from}`);
}

export async function upsertUser(
  profile: HcaProfile,
  avatarUrl: string | null = null,
  slackName: string | null = null,
): Promise<{ id: number; isNew: boolean; banned: boolean }> {
  await claimSlackOnlyUser(profile.sub, profile.slack_id);
  const row = await q().one<{
    id: string;
    is_new: boolean;
    banned: boolean;
  }>(sql`
    INSERT INTO users
        (hca_id, email, email_verified, name, given_name, family_name, nickname, slack_id, avatar_url, slack_name, verification_status, ysws_eligible, last_login_at)
        VALUES (${profile.sub}, ${profile.email}, ${profile.email_verified}, ${profile.name},
                ${profile.given_name}, ${profile.family_name}, ${profile.nickname}, ${profile.slack_id}, ${avatarUrl}, ${slackName},
                ${profile.verification_status}, ${profile.ysws_eligible}, NOW())
        ON CONFLICT (hca_id) DO UPDATE SET
          email = EXCLUDED.email,
          email_verified = EXCLUDED.email_verified,
          name = EXCLUDED.name,
          given_name = EXCLUDED.given_name,
          family_name = EXCLUDED.family_name,
          nickname = EXCLUDED.nickname,
          slack_id = EXCLUDED.slack_id,
          avatar_url = CASE WHEN EXCLUDED.slack_id IS NULL THEN NULL
                            ELSE COALESCE(EXCLUDED.avatar_url, users.avatar_url) END,
          slack_name = CASE WHEN EXCLUDED.slack_id IS NULL THEN NULL
                            ELSE COALESCE(EXCLUDED.slack_name, users.slack_name) END,
          verification_status = EXCLUDED.verification_status,
          ysws_eligible = EXCLUDED.ysws_eligible,
          last_login_at = NOW(),
          updated_at = NOW()
        RETURNING id, (xmax = 0) AS is_new, banned_at IS NOT NULL AS banned`);
  return { id: Number(row.id), isNew: row.is_new, banned: row.banned };
}

// They used the sign-up button, rather than signing in to RSVP.
export async function markSignedUp(userId: number): Promise<void> {
  await q().exec(sql`
    UPDATE users SET signed_up_at = now()
    WHERE id = ${userId} AND signed_up_at IS NULL`);
}

// People who haven't signed in since names started coming from Slack, who
// only ever RSVPed through the API, or whose Slack lookup failed at login.
// shortcut: a Slack ID that never resolves is asked about again on later
// runs; random order keeps those from starving the rest. Add a checked_at
// column if they ever fill a whole batch.
export async function backfillSlackNames(
  limit = 50,
  fetchProfile = fetchSlackProfile,
): Promise<number> {
  const rows = await q().many<{ id: string; slack_id: string }>(sql`
    SELECT id, slack_id FROM users
    WHERE slack_id IS NOT NULL AND slack_name IS NULL
    ORDER BY random() LIMIT ${limit}`);
  let filled = 0;
  for (const row of rows) {
    const { slackName, avatarUrl } = await fetchProfile(row.slack_id);
    if (!slackName) continue;
    filled += await q().exec(sql`
      UPDATE users
      SET slack_name = ${slackName}, avatar_url = COALESCE(avatar_url, ${avatarUrl})
      WHERE id = ${row.id} AND slack_id = ${row.slack_id}`);
  }
  return filled;
}

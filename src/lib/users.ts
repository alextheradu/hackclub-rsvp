import { q, sql, withTx, type Queryable } from "@/lib/db";
import { HcaProfile } from "./hca";
import { cancelAllRsvps, lockLiveEvents } from "./rsvps";
import { fetchSlackProfile } from "./slack";

// Stands in for hca_id until a Slack-only person signs in. Hack Club Auth's
// own ids look like "ident!abc", so the two never collide.
function slackOnlyId(slackId: string): string {
  return `slack:${slackId}`;
}

// One change at a time to who has a Slack ID.
async function lockSlackId(client: Queryable, slackId: string): Promise<void> {
  await q(client).exec(sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`slack:${slackId}`}, 0))`);
}

// For someone RSVPing from Slack who has never signed in. slackId must come
// from a signed Slack request. They can RSVP and get DMs, nothing else.
export async function createSlackOnlyUser(
  slackId: string,
  fetchProfile = fetchSlackProfile,
): Promise<number> {
  const { slackName, avatarUrl } = await fetchProfile(slackId);
  return withTx(async (client) => {
    const db = q(client);
    await lockSlackId(client, slackId);
    await db.exec(sql`
      INSERT INTO users (hca_id, slack_id, slack_name, avatar_url)
      VALUES (${slackOnlyId(slackId)}, ${slackId}, ${slackName}, ${avatarUrl})
      ON CONFLICT DO NOTHING`);
    // Theirs from an RSVP or a sign-in a moment ago, if that got here first.
    const row = await db.one<{ id: string }>(sql`
      SELECT id FROM users WHERE slack_id = ${slackId}`);
    return Number(row.id);
  });
}

// Hands a Slack-only person's RSVPs (and any ban) to their real account.
async function mergeSlackOnlyUser(
  client: Queryable,
  hcaId: string,
  slackId: string,
): Promise<void> {
  const db = q(client);
  const placeholder = await db.maybe<{ id: string }>(sql`
    SELECT id FROM users WHERE hca_id = ${slackOnlyId(slackId)}`);
  if (!placeholder) return;
  const from = Number(placeholder.id);
  const account = await db.maybe<{ id: string }>(sql`
    SELECT id FROM users WHERE hca_id = ${hcaId}`);
  if (!account) {
    await db.exec(sql`
      UPDATE users SET hca_id = ${hcaId}, updated_at = now() WHERE id = ${from}`);
    return;
  }
  // They already had an account, just not one linked to this Slack ID.
  const to = Number(account.id);

  // People before events, the order createRsvp locks them in. An RSVP either of
  // them is making right now finishes first, so it moves too.
  const people = await db.many<{ banned: boolean }>(sql`
    SELECT banned_at IS NOT NULL AS banned FROM users
    WHERE id = ANY(${[from, to]}::bigint[]) ORDER BY id FOR UPDATE`);
  await lockLiveEvents(client, [from, to]);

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
  // What is left is a second place at an event they're already in.
  await cancelAllRsvps(client, from);
  await db.exec(sql`UPDATE rsvps SET user_id = ${to} WHERE user_id = ${from}`);
  await db.exec(sql`
    UPDATE users u SET banned_at = COALESCE(u.banned_at, s.banned_at)
    FROM users s WHERE u.id = ${to} AND s.id = ${from}`);
  // Banning gives up a person's seats; so does turning out to be banned.
  if (people.some((person) => person.banned)) await cancelAllRsvps(client, to);
  await db.exec(sql`DELETE FROM users WHERE id = ${from}`);
}

// Bans follow the person, so one also covers the account they use next.
export async function carryBan(
  client: Queryable,
  userId: number,
): Promise<void> {
  await q(client).exec(sql`
    UPDATE users SET banned_at = COALESCE(banned_at, now()) WHERE id = ${userId}`);
  await cancelAllRsvps(client, userId);
}

// Makes this account the one that has the Slack ID. Both ids must come from
// Hack Club Auth, which gives a Slack account to one person at a time, so any
// other account still holding it is out of date. Call it in the transaction
// that then saves the account. Returns whether the account that had it was
// banned: then carryBan has to follow.
export async function claimSlackId(
  client: Queryable,
  hcaId: string,
  slackId: string | null,
): Promise<boolean> {
  if (!slackId) return false;
  const db = q(client);
  await lockSlackId(client, slackId);
  await mergeSlackOnlyUser(client, hcaId, slackId);
  const lost = await db.many<{ banned: boolean }>(sql`
    UPDATE users SET slack_id = NULL, updated_at = now()
    WHERE slack_id = ${slackId} AND hca_id <> ${hcaId}
    RETURNING banned_at IS NOT NULL AS banned`);
  return lost.some((account) => account.banned);
}

export async function upsertUser(
  profile: HcaProfile,
  avatarUrl: string | null = null,
  slackName: string | null = null,
): Promise<{
  id: number;
  isNew: boolean;
  banned: boolean;
  sessionVersion: number;
}> {
  const slackId = profile.slack_id || null;
  return withTx(async (client) => {
    const wasBanned = await claimSlackId(client, profile.sub, slackId);
    const row = await q(client).one<{
      id: string;
      is_new: boolean;
      banned: boolean;
      session_version: number;
    }>(sql`
      INSERT INTO users
          (hca_id, email, email_verified, name, given_name, family_name, nickname, slack_id, avatar_url, slack_name, verification_status, ysws_eligible, last_login_at)
          VALUES (${profile.sub}, ${profile.email}, ${profile.email_verified}, ${profile.name},
                  ${profile.given_name}, ${profile.family_name}, ${profile.nickname}, ${slackId}, ${avatarUrl}, ${slackName},
                  ${profile.verification_status}, ${profile.ysws_eligible}, NOW())
          ON CONFLICT (hca_id) DO UPDATE SET
            email = EXCLUDED.email,
            email_verified = EXCLUDED.email_verified,
            name = EXCLUDED.name,
            given_name = EXCLUDED.given_name,
            family_name = EXCLUDED.family_name,
            nickname = EXCLUDED.nickname,
            -- Unlinking or switching Slack mustn't free a banned person's old
            -- Slack ID, or a new account could start over with it.
            slack_id = CASE WHEN users.banned_at IS NULL THEN EXCLUDED.slack_id
                            ELSE COALESCE(users.slack_id, EXCLUDED.slack_id) END,
            avatar_url = CASE WHEN EXCLUDED.slack_id IS NULL THEN NULL
                              ELSE COALESCE(EXCLUDED.avatar_url, users.avatar_url) END,
            slack_name = CASE WHEN EXCLUDED.slack_id IS NULL THEN NULL
                              ELSE COALESCE(EXCLUDED.slack_name, users.slack_name) END,
            verification_status = EXCLUDED.verification_status,
            ysws_eligible = EXCLUDED.ysws_eligible,
            last_login_at = NOW(),
            updated_at = NOW()
          RETURNING id, (xmax = 0) AS is_new, banned_at IS NOT NULL AS banned, session_version`);
    const id = Number(row.id);
    if (wasBanned) await carryBan(client, id);
    return {
      id,
      isNew: row.is_new,
      banned: row.banned || wasBanned,
      sessionVersion: row.session_version,
    };
  });
}

export async function sessionVersion(userId: number): Promise<number> {
  const row = await q().maybe<{ session_version: number }>(sql`
    SELECT session_version FROM users WHERE id = ${userId}`);
  return row?.session_version ?? 0;
}

// Signs them out everywhere, custom domains included.
export async function endSessions(userId: number): Promise<void> {
  await q().exec(sql`
    UPDATE users SET session_version = session_version + 1 WHERE id = ${userId}`);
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

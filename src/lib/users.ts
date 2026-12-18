import { q, sql } from "@/lib/db";
import { HcaProfile } from "./hca";
import { fetchSlackProfile } from "./slack";

export async function upsertUser(
  profile: HcaProfile,
  avatarUrl: string | null = null,
  slackName: string | null = null,
): Promise<{ id: number; isNew: boolean; banned: boolean }> {
  const row = await q().one<{ id: string; is_new: boolean; banned: boolean }>(sql`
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

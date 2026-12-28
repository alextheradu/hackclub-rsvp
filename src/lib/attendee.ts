import { q, sql, withTx } from "@/lib/db";
import { carryBan, claimSlackId } from "@/lib/users";

const USERINFO_URL = "https://auth.hackclub.com/oauth/userinfo";

export type AttendeeResult =
  | { ok: true; userId: number }
  | { ok: false; reason: "invalid_token" | "no_email" };

// Proves who the attendee is by asking Hack Club Auth who owns the access
// token. A caller-supplied user id or email would prove nothing.
// Throws when Hack Club Auth is unreachable, so the caller can report an outage.
export async function attendeeFromHcaToken(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AttendeeResult> {
  const res = await fetchImpl(USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, reason: "invalid_token" };
  }
  if (!res.ok) throw new Error(`HCA userinfo failed with status ${res.status}`);

  const profile = (await res.json()) as Record<string, unknown>;
  const text = (key: string) =>
    typeof profile[key] === "string" && profile[key] ? profile[key] : null;
  const flag = (key: string) =>
    typeof profile[key] === "boolean" ? profile[key] : null;

  const sub = text("sub");
  if (!sub) return { ok: false, reason: "invalid_token" };

  // The organizer sees the attendee's email either way, so the attendee has to
  // have shared it with the integration, not just with us.
  const email = text("email");
  if (!email) return { ok: false, reason: "no_email" };
  // The integration's Hack Club Auth app may have fewer scopes than ours, so
  // an existing user keeps what a real login stored; only missing or
  // eligibility fields are refreshed.
  return withTx(async (client) => {
    const db = q(client);
    const wasBanned = await claimSlackId(client, sub, text("slack_id"));
    const existing = await db.maybe<{ id: string }>(sql`
      UPDATE users SET
        verification_status = COALESCE(${text("verification_status")}, verification_status),
        ysws_eligible = COALESCE(${flag("ysws_eligible")}::boolean, ysws_eligible),
        slack_id = COALESCE(slack_id, ${text("slack_id")}),
        name = COALESCE(name, ${text("name")}),
        email_verified = CASE WHEN email IS NULL THEN ${flag("email_verified")}::boolean
                              ELSE email_verified END,
        email = COALESCE(email, ${email}),
        updated_at = now()
      WHERE hca_id = ${sub}
      RETURNING id`);
    if (existing) {
      if (wasBanned) await carryBan(client, Number(existing.id));
      return { ok: true, userId: Number(existing.id) };
    }

    const created = await db.one<{ id: string }>(sql`
      INSERT INTO users
        (hca_id, email, email_verified, name, given_name, family_name, nickname,
         slack_id, verification_status, ysws_eligible)
      VALUES (${sub}, ${email}, ${flag("email_verified")}, ${text("name")},
              ${text("given_name")}, ${text("family_name")}, ${text("nickname")},
              ${text("slack_id")}, ${text("verification_status")}, ${flag("ysws_eligible")})
      ON CONFLICT (hca_id) DO UPDATE SET updated_at = now()
      RETURNING id`);
    if (wasBanned) await carryBan(client, Number(created.id));
    return { ok: true, userId: Number(created.id) };
  });
}

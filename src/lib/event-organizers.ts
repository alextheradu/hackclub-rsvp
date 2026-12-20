import { q, sql } from "@/lib/db";
import { canManageEvent } from "@/lib/events";
import { hit } from "@/lib/ratelimit";

export type OrganizerSource = "org" | "program" | "event";

export type Organizer = {
  userId: number;
  name: string | null;
  slackId: string | null;
  email: string;
  source: OrganizerSource;
};

export type PendingInvite = { id: number; email: string; createdAt: Date };

export async function listOrganizers(
  userId: number,
  eventId: number,
): Promise<{ organizers: Organizer[]; invites: PendingInvite[] } | null> {
  if (!(await canManageEvent(userId, eventId))) return null;
  // Site admins (role 'admin') joined from the admin panel and aren't listed.
  const people = await q().many<{
    id: string;
    name: string | null;
    slack_id: string | null;
    email: string;
    source: OrganizerSource;
  }>(sql`
    SELECT * FROM (
      SELECT DISTINCT ON (u.id) u.id, COALESCE(u.slack_name, u.name) AS name,
             u.slack_id, u.email, w.source, w.rank, w.joined
      FROM (
        SELECT m.user_id, 'org' AS source, 1 AS rank, m.created_at AS joined
        FROM events e JOIN org_members m ON m.org_id = e.org_id
        WHERE e.id = ${eventId} AND m.role = 'owner'
        UNION ALL
        SELECT o.user_id, 'program', 2, o.created_at
        FROM events e JOIN event_organizers o ON o.event_id = e.parent_id
        WHERE e.id = ${eventId}
        UNION ALL
        SELECT o.user_id, 'event', 3, o.created_at
        FROM event_organizers o
        WHERE o.event_id = ${eventId}
      ) w
      JOIN users u ON u.id = w.user_id
      ORDER BY u.id, w.rank
    ) people
    ORDER BY rank, joined, id`);
  const invites = await q().many<{
    id: string;
    email: string;
    created_at: Date;
  }>(sql`
    SELECT id, email, created_at FROM event_invites
    WHERE event_id = ${eventId}
    ORDER BY created_at, id`);
  return {
    organizers: people.map((p) => ({
      userId: Number(p.id),
      name: p.name,
      slackId: p.slack_id,
      email: p.email,
      source: p.source,
    })),
    invites: invites.map((i) => ({
      id: Number(i.id),
      email: i.email,
      createdAt: i.created_at,
    })),
  };
}

export type AddOrganizerResult =
  "added" | "invited" | "already" | "invalid" | "not_member" | "rate_limited";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function addOrganizer(
  userId: number,
  eventId: number,
  rawEmail: string,
): Promise<AddOrganizerResult> {
  if (!(await canManageEvent(userId, eventId))) return "not_member";
  if (!(await hit(`add-organizer:user:${userId}`, 20, 3600)).allowed) {
    return "rate_limited";
  }
  const email = rawEmail.trim();
  if (email.length > 254 || !EMAIL.test(email)) return "invalid";

  // Only a verified, unbanned account may be added on its email alone.
  const found = await q().maybe<{ id: string }>(sql`
    SELECT id FROM users
    WHERE lower(trim(email)) = lower(${email})
      AND email_verified = true AND banned_at IS NULL
    ORDER BY created_at DESC, id DESC
    LIMIT 1`);
  if (found) {
    // Through the org or the program already; a site admin (role 'admin')
    // who only joined to look after it still gets added for real.
    const manages = await q().exec(sql`
      SELECT 1 FROM event_managers
      WHERE event_id = ${eventId} AND user_id = ${found.id} AND role <> 'admin'`);
    if (manages) return "already";
    const inserted = await q().exec(sql`
      INSERT INTO event_organizers (event_id, user_id, added_by)
      VALUES (${eventId}, ${found.id}, ${userId})
      ON CONFLICT (event_id, user_id) DO NOTHING`);
    if (!inserted) return "already";
    await q().exec(sql`
      DELETE FROM event_invites
      WHERE event_id = ${eventId} AND lower(email) = lower(${email})`);
    return "added";
  }

  try {
    await q().exec(sql`
      INSERT INTO event_invites (event_id, email, invited_by)
      VALUES (${eventId}, ${email}, ${userId})`);
    return "invited";
  } catch (error) {
    // One pending invite per event and email, any case.
    if ((error as { code?: string }).code === "23505") return "already";
    throw error;
  }
}

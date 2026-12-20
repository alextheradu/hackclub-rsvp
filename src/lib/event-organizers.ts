import { q, sql } from "@/lib/db";
import { canManageEvent } from "@/lib/events";

// How someone runs the event: through its org, through its program, or
// added to this event. Only "event" can be removed from this event's page.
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

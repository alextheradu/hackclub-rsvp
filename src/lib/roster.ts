import { toLocalDateTime } from "@/lib/datetime";
import { q, sql } from "@/lib/db";
import type { Answers, Question } from "@/lib/questions";
import {
  likePattern,
  type RosterFilter,
  type RosterStatus,
} from "@/lib/roster-filter";
import type { DayCount } from "@/lib/rsvp-timeline";

export type RosterEntry = {
  rsvpId: number;
  name: string | null;
  email: string | null;
  slackId: string | null;
  avatarUrl: string | null;
  status: RosterStatus;
  rsvpedAt: Date;
  answers: Answers;
};

type EntryRow = {
  id: string;
  name: string | null;
  email: string | null;
  slack_id: string | null;
  avatar_url: string | null;
  status: RosterStatus;
  created_at: Date;
  answers: Answers;
};

function toEntry(row: EntryRow): RosterEntry {
  return {
    rsvpId: Number(row.id),
    name: row.name,
    email: row.email,
    slackId: row.slack_id,
    avatarUrl: row.avatar_url,
    status: row.status,
    rsvpedAt: row.created_at,
    answers: row.answers,
  };
}

export type RosterCounts = Record<RosterStatus, number> & { all: number };

async function isEventMember(
  db: ReturnType<typeof q>,
  userId: number,
  eventId: number,
): Promise<boolean> {
  const rows = await db.exec(sql`
    SELECT 1 FROM event_managers
    WHERE event_id = ${eventId} AND user_id = ${userId}`);
  return rows > 0;
}

export async function getRoster(
  userId: number,
  eventId: number,
  filter: RosterFilter = {},
): Promise<RosterEntry[] | null> {
  const db = q();
  if (!(await isEventMember(db, userId, eventId))) return null;

  const status = filter.status ?? null;
  const pattern = filter.q ? likePattern(filter.q) : null;
  const rows = await db.many<EntryRow>(sql`
    SELECT r.id, COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, u.avatar_url, r.status, r.created_at, r.answers
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ${eventId}
      AND (${status}::text IS NULL OR r.status = ${status})
      AND (${pattern}::text IS NULL OR COALESCE(u.slack_name, u.name) ILIKE ${pattern} OR u.email ILIKE ${pattern} OR u.slack_id ILIKE ${pattern})
    ORDER BY array_position(ARRAY['confirmed', 'waitlisted', 'cancelled'], r.status), r.created_at, r.id`);
  return rows.map(toEntry);
}

export async function getRosterCounts(
  userId: number,
  eventId: number,
  search?: string,
): Promise<RosterCounts | null> {
  const db = q();
  if (!(await isEventMember(db, userId, eventId))) return null;

  const pattern = search ? likePattern(search) : null;
  const row = await db.one<RosterCounts>(sql`
    SELECT count(*)::int AS "all",
           count(*) FILTER (WHERE r.status = 'confirmed')::int AS confirmed,
           count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted,
           count(*) FILTER (WHERE r.status = 'cancelled')::int AS cancelled
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ${eventId}
      AND (${pattern}::text IS NULL OR COALESCE(u.slack_name, u.name) ILIKE ${pattern} OR u.email ILIKE ${pattern} OR u.slack_id ILIKE ${pattern})`);
  return row;
}

// A dropdown question, and how many people picked each of its options.
export type AnswerCounts = {
  id: string;
  label: string;
  options: { answer: string; confirmed: number; waitlisted: number }[];
};

export async function getAnswerCounts(
  userId: number,
  eventId: number,
  questions: Question[],
): Promise<AnswerCounts[]> {
  const dropdowns = questions.filter((question) => question.type === "select");
  if (dropdowns.length === 0) return [];
  const rows = await q().many<{
    id: string;
    answer: string;
    confirmed: number;
    waitlisted: number;
  }>(sql`
    SELECT a.key AS id, a.value AS answer,
           count(*) FILTER (WHERE r.status = 'confirmed')::int AS confirmed,
           count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted
    FROM rsvps r
    CROSS JOIN LATERAL jsonb_each_text(r.answers) AS a
    WHERE r.event_id = ${eventId}
      AND a.key = ANY(${dropdowns.map((question) => question.id)}::text[])
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = r.event_id AND m.user_id = ${userId})
    GROUP BY a.key, a.value`);
  return dropdowns.map(({ id, label, options }) => ({
    id,
    label,
    options: options.map((answer) => {
      const row = rows.find((r) => r.id === id && r.answer === answer);
      return {
        answer,
        confirmed: row?.confirmed ?? 0,
        waitlisted: row?.waitlisted ?? 0,
      };
    }),
  }));
}

export async function getRecentRsvps(
  userId: number,
  eventId: number,
  limit = 5,
): Promise<RosterEntry[]> {
  const rows = await q().many<EntryRow>(sql`
    SELECT r.id, COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, u.avatar_url, r.status, r.created_at, r.answers
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ${eventId} AND r.status <> 'cancelled'
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = r.event_id AND m.user_id = ${userId})
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT ${limit}`);
  return rows.map(toEntry);
}

export async function getRsvpDays(
  userId: number,
  eventId: number,
): Promise<DayCount[]> {
  // Days are bucketed here, not with AT TIME ZONE: the timezone is free text
  // that Intl accepts but Postgres can reject ("+0530") or read differently
  // ("+05:30", "IST"), which broke the Overview tab.
  const rows = await q().many<{ created_at: Date; timezone: string }>(sql`
    SELECT r.created_at, e.timezone
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    WHERE r.event_id = ${eventId} AND r.status <> 'cancelled'
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = e.id AND m.user_id = ${userId})
    ORDER BY r.created_at`);
  const counts = new Map<string, number>();
  for (const row of rows) {
    const day = toLocalDateTime(row.created_at, row.timezone).slice(0, 10);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return [...counts]
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

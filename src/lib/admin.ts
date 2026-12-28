import { isAdmin } from "@/lib/admin-email";
import { eventKey, type EventKind } from "@/lib/slug";
import { q, sql, withTx } from "@/lib/db";
import { getEventByKey } from "@/lib/events";
import { removeDomain } from "@/lib/domains";
import { discardLogo } from "@/lib/logo";
import { r2FromEnv, type ObjectStorage } from "@/lib/r2";
import { cancelAllRsvps } from "@/lib/rsvps";
import type { OutboxChannel } from "@/lib/outbox";

export { isAdmin, isAdminEmail } from "@/lib/admin-email";

const LIMIT = 200;

// "%" and "_" are wildcards in ILIKE; escape them so a search is literal.
function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export type AdminStats = {
  users: number;
  orgs: number;
  events: number;
  confirmed: number;
  waitlisted: number;
  liveDomains: number;
  outboxPending: number;
  outboxFailed: number;
};

export async function adminStats(): Promise<AdminStats> {
  const row = await q().one<{
    users: number;
    orgs: number;
    events: number;
    confirmed: number;
    waitlisted: number;
    live_domains: number;
    outbox_pending: number;
    outbox_failed: number;
  }>(sql`
    SELECT
      (SELECT count(*) FROM users)::int AS users,
      (SELECT count(*) FROM orgs)::int AS orgs,
      (SELECT count(*) FROM events)::int AS events,
      (SELECT count(*) FROM rsvps WHERE status = 'confirmed')::int AS confirmed,
      (SELECT count(*) FROM rsvps WHERE status = 'waitlisted')::int AS waitlisted,
      (SELECT count(*) FROM custom_domains
         WHERE status IN ('pending', 'active'))::int AS live_domains,
      (SELECT count(*) FROM outbox WHERE status = 'pending')::int AS outbox_pending,
      (SELECT count(*) FROM outbox WHERE status = 'failed')::int AS outbox_failed`);
  return {
    users: row.users,
    orgs: row.orgs,
    events: row.events,
    confirmed: row.confirmed,
    waitlisted: row.waitlisted,
    liveDomains: row.live_domains,
    outboxPending: row.outbox_pending,
    outboxFailed: row.outbox_failed,
  };
}

export type AdminEvent = {
  slug: string;
  title: string;
  kind: EventKind;
  startsAt: Date | null;
  timezone: string;
  cancelled: boolean;
  published: boolean;
  orgName: string;
  // For a sub-RSVP: the slug of the program it is under.
  parentSlug: string | null;
  // Names the event to every admin action: "my-ysws" or "my-ysws.kickoff".
  key: string;
  confirmed: number;
  waitlisted: number;
  // Whether the viewing admin is already an organizer of the event's org.
  member: boolean;
  // Whether that membership came from Manage, so Leave can undo it.
  joined: boolean;
};

export async function listAllEvents(
  adminId: number,
  search = "",
): Promise<AdminEvent[]> {
  const pattern = likePattern(search.trim());
  const rows = await q().many<{
    slug: string;
    title: string;
    kind: EventKind;
    starts_at: Date | null;
    timezone: string;
    cancelled: boolean;
    published: boolean;
    org_name: string;
    parent_slug: string | null;
    confirmed: number;
    waitlisted: number;
    member: boolean;
    joined: boolean;
  }>(sql`
    SELECT e.slug, e.title, e.kind, e.starts_at, e.timezone,
           e.cancelled_at IS NOT NULL AS cancelled,
           e.published_at IS NOT NULL AS published, o.name AS org_name,
           p.slug AS parent_slug, c.confirmed, c.waitlisted,
           EXISTS (SELECT 1 FROM org_members m
                   WHERE m.org_id = e.org_id AND m.user_id = ${adminId}) AS member,
           EXISTS (SELECT 1 FROM org_members m
                   WHERE m.org_id = e.org_id AND m.user_id = ${adminId}
                     AND m.role = 'admin') AS joined
    FROM events e
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN events p ON p.id = e.parent_id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE r.status = 'confirmed')::int AS confirmed,
             count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted
      FROM rsvps r WHERE r.event_id = e.id
    ) c
    WHERE e.title ILIKE ${pattern} OR e.slug ILIKE ${pattern} OR o.name ILIKE ${pattern}
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT ${LIMIT}`);
  return rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    kind: row.kind,
    startsAt: row.starts_at,
    timezone: row.timezone,
    cancelled: row.cancelled,
    published: row.published,
    orgName: row.org_name,
    parentSlug: row.parent_slug,
    key: eventKey({ slug: row.slug, parentSlug: row.parent_slug }),
    confirmed: row.confirmed,
    waitlisted: row.waitlisted,
    member: row.member,
    joined: row.joined,
  }));
}

export type AdminUser = {
  id: number;
  name: string | null;
  email: string | null;
  slackId: string | null;
  createdAt: Date;
  lastLoginAt: Date | null;
  orgs: string[];
  rsvps: number;
  banned: boolean;
};

export async function listUsers(search = ""): Promise<AdminUser[]> {
  const pattern = likePattern(search.trim());
  const rows = await q().many<{
    id: string;
    name: string | null;
    email: string | null;
    slack_id: string | null;
    created_at: Date;
    last_login_at: Date | null;
    orgs: string[];
    rsvps: number;
    banned: boolean;
  }>(sql`
    SELECT u.id, COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, u.created_at, u.last_login_at,
           u.banned_at IS NOT NULL AS banned,
           coalesce((SELECT array_agg(o.name ORDER BY o.name)
                     FROM org_members m JOIN orgs o ON o.id = m.org_id
                     WHERE m.user_id = u.id), '{}') AS orgs,
           (SELECT count(*) FROM rsvps r
            WHERE r.user_id = u.id AND r.status <> 'cancelled')::int AS rsvps
    FROM users u
    WHERE u.email ILIKE ${pattern} OR coalesce(u.slack_name, u.name, '') ILIKE ${pattern}
       OR coalesce(u.slack_id, '') ILIKE ${pattern}
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT ${LIMIT}`);
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    email: row.email,
    slackId: row.slack_id,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    orgs: row.orgs,
    rsvps: row.rsvps,
    banned: row.banned,
  }));
}

export type AdminDomain = {
  eventId: number;
  eventSlug: string;
  host: string;
  status: "pending" | "active" | "failed";
  failureReason: string | null;
  expiresAt: Date;
};

export async function listDomains(): Promise<AdminDomain[]> {
  const rows = await q().many<{
    event_id: string;
    slug: string;
    host: string;
    status: AdminDomain["status"];
    failure_reason: string | null;
    expires_at: Date;
  }>(sql`
    SELECT d.event_id, e.slug, d.host, d.status, d.failure_reason, d.expires_at
    FROM custom_domains d JOIN events e ON e.id = d.event_id
    WHERE d.status <> 'removed'
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT ${LIMIT}`);
  return rows.map((row) => ({
    eventId: Number(row.event_id),
    eventSlug: row.slug,
    host: row.host,
    status: row.status,
    failureReason: row.failure_reason,
    expiresAt: row.expires_at,
  }));
}

export type OutboxCount = {
  channel: OutboxChannel;
  pending: number;
  failed: number;
};

export async function outboxCounts(): Promise<OutboxCount[]> {
  return q().many<OutboxCount>(sql`
    SELECT c.channel,
           count(o.id) FILTER (WHERE o.status = 'pending')::int AS pending,
           count(o.id) FILTER (WHERE o.status = 'failed')::int AS failed
    FROM (VALUES ('email'), ('slack'), ('webhook')) AS c(channel)
    LEFT JOIN outbox o ON o.channel = c.channel AND o.status <> 'sent'
    GROUP BY c.channel
    ORDER BY c.channel`);
}

// key names the event as the dashboard does: "my-ysws", or "my-ysws.kickoff"
// for a sub-RSVP. False when there is no such event.
export async function joinEventOrg(
  adminId: number,
  key: string,
): Promise<boolean> {
  const event = await getEventByKey(key);
  if (!event) return false;
  await q().exec(sql`
    INSERT INTO org_members (org_id, user_id, role)
    VALUES (${event.orgId}, ${adminId}, 'admin')
    ON CONFLICT (org_id, user_id) DO NOTHING`);
  return true;
}

export async function leaveEventOrg(
  adminId: number,
  key: string,
): Promise<void> {
  const event = await getEventByKey(key);
  if (!event) return;
  await q().exec(sql`
    DELETE FROM org_members
    WHERE org_id = ${event.orgId} AND user_id = ${adminId} AND role = 'admin'`);
}

export type DeleteEventResult = "ok" | "not_found" | "cloudflare_error";

// Deletes the event and, by cascade, its RSVPs, API keys and domain rows.
// A program's sub-RSVPs go with it; they have no domain or uploads of their
// own. The custom domain comes off Cloudflare first; if that fails nothing
// is deleted, so no hostname is left serving a missing event.
export async function deleteEventForever(
  key: string,
  remove: typeof removeDomain = removeDomain,
  storage: ObjectStorage | null = r2FromEnv(),
): Promise<DeleteEventResult> {
  const event = await getEventByKey(key);
  if (!event) return "not_found";
  const domain = await remove(event.id);
  if (!domain.ok && domain.reason === "cloudflare_error")
    return "cloudflare_error";
  await withTx(async (client) => {
    const db = q(client);
    await db.exec(sql`DELETE FROM events WHERE parent_id = ${event.id}`);
    await db.exec(sql`DELETE FROM events WHERE id = ${event.id}`);
  });
  await discardLogo(storage, event.logoKey);
  await discardLogo(storage, event.fontKey);
  return "ok";
}

// Banning signs the user out everywhere (sessions check banned_at), blocks
// new sign-ins, and gives up their seats so the waitlists move.
// slackId finds the person when their row is gone: a Slack-only one is merged
// away when they sign in, maybe since the admin loaded the page.
export async function setUserBanned(
  userId: number,
  banned: boolean,
  slackId: string | null = null,
): Promise<void> {
  const changed = await q().exec(sql`
    UPDATE users
    SET banned_at = CASE WHEN ${banned}::boolean THEN coalesce(banned_at, now()) END
    WHERE id = ${userId}`);
  if (!changed) {
    const now = await q().maybe<{ id: string }>(sql`
      SELECT id FROM users WHERE slack_id = ${slackId}`);
    if (now) await setUserBanned(Number(now.id), banned);
    return;
  }
  if (!banned) return;
  await withTx((client) => cancelAllRsvps(client, userId));
}

// Someone taken off ADMIN_EMAILS loses the events they joined as an admin.
// The database can't see that list, so this runs at every start.
export async function dropFormerAdmins(): Promise<number> {
  const joined = await q().many<{
    id: string;
    email: string | null;
    emailVerified: boolean;
  }>(sql`
    SELECT DISTINCT u.id, u.email, u.email_verified IS TRUE AS "emailVerified"
    FROM org_members m JOIN users u ON u.id = m.user_id
    WHERE m.role = 'admin'`);
  const former = joined.filter((user) => !isAdmin(user)).map((user) => user.id);
  return q().exec(sql`
    DELETE FROM org_members
    WHERE role = 'admin' AND user_id = ANY(${former}::bigint[])`);
}

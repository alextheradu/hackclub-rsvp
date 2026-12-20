import { q, sql, withTx } from "@/lib/db";
import { hit } from "@/lib/ratelimit";

export type Organizer = {
  userId: number;
  name: string | null;
  slackId: string | null;
  email: string;
};

export type PendingInvite = { id: number; email: string; createdAt: Date };

// Site admins (role 'admin') joined through the admin panel and stay hidden here.
async function isOrganizer(userId: number, orgId: number): Promise<boolean> {
  const row = await q().maybe(sql`
    SELECT 1 FROM org_members
    WHERE org_id = ${orgId} AND user_id = ${userId} AND role = 'owner'`);
  return row !== undefined;
}

export async function listOrganizers(
  userId: number,
  orgId: number,
): Promise<{ organizers: Organizer[]; invites: PendingInvite[] } | null> {
  if (!(await isOrganizer(userId, orgId))) return null;
  const members = await q().many<{
    id: string;
    name: string | null;
    slack_id: string | null;
    email: string;
  }>(sql`
    SELECT u.id, COALESCE(u.slack_name, u.name) AS name, u.slack_id, u.email
    FROM org_members m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ${orgId} AND m.role = 'owner'
    ORDER BY m.created_at, u.id`);
  const invites = await q().many<{
    id: string;
    email: string;
    created_at: Date;
  }>(sql`
    SELECT id, email, created_at FROM org_invites
    WHERE org_id = ${orgId}
    ORDER BY created_at, id`);
  return {
    organizers: members.map((m) => ({
      userId: Number(m.id),
      name: m.name,
      slackId: m.slack_id,
      email: m.email,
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
  orgId: number,
  rawEmail: string,
): Promise<AddOrganizerResult> {
  if (!(await isOrganizer(userId, orgId))) return "not_member";
  if (!(await hit(`add-organizer:user:${userId}`, 20, 3600)).allowed) {
    return "rate_limited";
  }
  const email = rawEmail.trim();
  if (email.length > 254 || !EMAIL.test(email)) return "invalid";

  const found = await q().maybe<{ id: string }>(sql`
    SELECT id FROM users
    WHERE lower(trim(email)) = lower(${email})
      AND email_verified = true AND banned_at IS NULL
    ORDER BY created_at DESC, id DESC
    LIMIT 1`);
  if (found) {
    const added = await q().exec(sql`
      INSERT INTO org_members (org_id, user_id, role)
      VALUES (${orgId}, ${found.id}, 'owner')
      ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'owner'
      WHERE org_members.role = 'admin'`);
    if (added === 0) return "already";
    await q().exec(sql`
      DELETE FROM org_invites
      WHERE org_id = ${orgId} AND lower(email) = lower(${email})`);
    return "added";
  }

  try {
    await q().exec(sql`
      INSERT INTO org_invites (org_id, email, invited_by)
      VALUES (${orgId}, ${email}, ${userId})`);
    return "invited";
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return "already";
    throw error;
  }
}

export async function removeOrganizer(
  userId: number,
  orgId: number,
  targetUserId: number,
): Promise<"ok" | "last" | "not_member" | "not_found"> {
  return withTx(async (client) => {
    // The lock makes two people removing each other wait their turn, so one stays.
    const rows = await q(client).many<{ user_id: string }>(sql`
      SELECT user_id FROM org_members
      WHERE org_id = ${orgId} AND role = 'owner'
      FOR UPDATE`);
    const ids = rows.map((row) => Number(row.user_id));
    if (!ids.includes(userId)) return "not_member";
    if (!ids.includes(targetUserId)) return "not_found";
    if (ids.length === 1) return "last";
    await q(client).exec(sql`
      DELETE FROM org_members
      WHERE org_id = ${orgId} AND user_id = ${targetUserId}`);
    return "ok";
  });
}

export async function cancelInvite(
  userId: number,
  orgId: number,
  inviteId: number,
): Promise<"ok" | "not_member" | "not_found"> {
  if (!(await isOrganizer(userId, orgId))) return "not_member";
  const deleted = await q().exec(sql`
    DELETE FROM org_invites WHERE id = ${inviteId} AND org_id = ${orgId}`);
  return deleted === 0 ? "not_found" : "ok";
}

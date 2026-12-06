import type { Cloudflare } from "@/lib/cloudflare";
import { q, sql, withTx } from "@/lib/db";
import { enqueue } from "@/lib/outbox";

// AGENTS.md: email the organizer 10 days before a domain expires.
const WARN_MS = 10 * 24 * 60 * 60 * 1000;

export type ExpireCloudflare = Pick<Cloudflare, "deleteHostname">;

export type ExpireResult = { removed: number; warned: number; errors: number };

type ExpiredRow = { id: string; host: string; cf_hostname_id: string | null };
type ExpiringRow = { id: string; host: string; event_id: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

// Daily. Expired domains leave Cloudflare first and are only marked removed
// once that delete succeeds (a 404 counts, the client treats it as gone), so
// a failed delete is retried tomorrow instead of leaking a billed hostname.
async function expire(
  now: Date,
  cloudflare: ExpireCloudflare,
  result: ExpireResult,
): Promise<void> {
  const rows = await q().many<ExpiredRow>(sql`
    SELECT id, host, cf_hostname_id FROM custom_domains
    WHERE status IN ('pending', 'active') AND expires_at <= ${now}
    ORDER BY id`);

  for (const row of rows) {
    try {
      if (row.cf_hostname_id)
        await cloudflare.deleteHostname(row.cf_hostname_id);
      const removed = await q().exec(sql`
        UPDATE custom_domains SET status = 'removed'
        WHERE id = ${row.id} AND status IN ('pending', 'active')`);
      if (removed === 1) result.removed++;
    } catch (error) {
      result.errors++;
      console.error(
        `custom domain ${row.host}: expiry failed: ${errorMessage(error)}`,
      );
    }
  }
}

// warned_at is claimed in the same transaction as the emails are queued, so
// a crash can't leave a domain marked warned with nothing sent, and two
// overlapping runs can't both warn.
async function warn(now: Date, result: ExpireResult): Promise<void> {
  const warnBefore = new Date(now.getTime() + WARN_MS);
  const rows = await q().many<ExpiringRow>(sql`
    SELECT id, host, event_id FROM custom_domains
    WHERE status = 'active' AND warned_at IS NULL
      AND expires_at > ${now} AND expires_at <= ${warnBefore}
    ORDER BY id`);

  for (const row of rows) {
    try {
      const warned = await withTx(async (client) => {
        const db = q(client);
        const claimed = await db.exec(sql`
          UPDATE custom_domains SET warned_at = ${now}
          WHERE id = ${row.id} AND status = 'active' AND warned_at IS NULL`);
        if (claimed !== 1) return false;

        const organizers = await db.many<{ user_id: string }>(sql`
          SELECT m.user_id FROM org_members m
          JOIN events e ON e.org_id = m.org_id
          WHERE e.id = ${row.event_id}
          ORDER BY m.user_id`);
        for (const { user_id } of organizers) {
          await enqueue(client, {
            channel: "email",
            kind: "domain_expiring",
            payload: { domainId: Number(row.id), userId: Number(user_id) },
            dedupeKey: `domain_expiring:${row.id}:${user_id}`,
          });
        }
        return true;
      });
      if (warned) result.warned++;
    } catch (error) {
      result.errors++;
      console.error(
        `custom domain ${row.host}: expiry warning failed: ${errorMessage(error)}`,
      );
    }
  }
}

export async function expireAndWarn(
  now: Date,
  cloudflare: ExpireCloudflare,
): Promise<ExpireResult> {
  const result: ExpireResult = { removed: 0, warned: 0, errors: 0 };
  await expire(now, cloudflare, result);
  await warn(now, result);
  return result;
}

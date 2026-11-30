import {
  CloudflareError,
  type Cloudflare,
  type HostnameStatus,
} from "@/lib/cloudflare";
import { q, sql } from "@/lib/db";

// AGENTS.md: give up on a domain that hasn't validated within 24 hours.
const PENDING_LIMIT_MS = 24 * 60 * 60 * 1000;

export type PollCloudflare = Pick<
  Cloudflare,
  "getHostname" | "refreshHostname" | "deleteHostname"
>;

export type PollResult = {
  activated: number;
  refreshed: number;
  failed: number;
  errors: number;
};

type PendingRow = {
  id: string;
  host: string;
  cf_hostname_id: string | null;
  created_at: Date;
};

// Status updates only apply while the row is still pending, so a domain the
// organizer removed mid-poll is never resurrected or overwritten.
async function activate(id: string, now: Date): Promise<boolean> {
  return (
    (await q().exec(sql`
      UPDATE custom_domains SET status = 'active', activated_at = ${now}
      WHERE id = ${id} AND status = 'pending'`)) === 1
  );
}

async function fail(id: string, reason: string): Promise<boolean> {
  return (
    (await q().exec(sql`
      UPDATE custom_domains SET status = 'failed', failure_reason = ${reason}
      WHERE id = ${id} AND status = 'pending'`)) === 1
  );
}

function describeStatus(s: HostnameStatus): string {
  return `hostname ${s.status}, certificate ${s.sslStatus ?? "none"}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

// Every 5 minutes. A GET alone doesn't make Cloudflare re-check, and its own
// retries back off to hours apart, so unvalidated domains get a no-change
// PATCH that triggers a check now.
export async function pollPending(
  now: Date,
  cloudflare: PollCloudflare,
): Promise<PollResult> {
  const result: PollResult = {
    activated: 0,
    refreshed: 0,
    failed: 0,
    errors: 0,
  };
  const rows = await q().many<PendingRow>(sql`
    SELECT id, host, cf_hostname_id, created_at FROM custom_domains
    WHERE status = 'pending' ORDER BY id`);

  for (const row of rows) {
    const overdue = now.getTime() - row.created_at.getTime() > PENDING_LIMIT_MS;

    if (!row.cf_hostname_id) {
      // Shouldn't happen since addDomain sets the id in the same transaction.
      if (overdue && (await fail(row.id, "never registered with Cloudflare")))
        result.failed++;
      continue;
    }

    try {
      let status: HostnameStatus;
      try {
        status = await cloudflare.getHostname(row.cf_hostname_id);
      } catch (error) {
        if (error instanceof CloudflareError && error.status === 404) {
          if (await fail(row.id, "Cloudflare hostname no longer exists"))
            result.failed++;
          continue;
        }
        throw error;
      }

      if (status.status === "active" && status.sslStatus === "active") {
        if (await activate(row.id, now)) result.activated++;
      } else if (overdue) {
        // Delete first: only mark failed once Cloudflare has let it go.
        await cloudflare.deleteHostname(row.cf_hostname_id);
        const reason = `not validated within 24 hours (${describeStatus(status)})`;
        if (await fail(row.id, reason)) result.failed++;
      } else {
        await cloudflare.refreshHostname(row.cf_hostname_id);
        result.refreshed++;
      }
    } catch (error) {
      result.errors++;
      console.error(
        `custom domain ${row.host}: poll failed: ${errorMessage(error)}`,
      );
    }
  }
  return result;
}

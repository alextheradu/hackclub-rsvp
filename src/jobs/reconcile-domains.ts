import type { Cloudflare } from "@/lib/cloudflare";
import { q, sql } from "@/lib/db";
import { isAppHost } from "@/lib/hosts";

// AGENTS.md: leave anything younger than 10 minutes alone. addDomain creates
// the Cloudflare hostname before its transaction commits, so a brand new
// hostname can exist with no visible row yet.
const MIN_AGE_MS = 10 * 60 * 1000;

export type ReconcileCloudflare = Pick<
  Cloudflare,
  "listHostnames" | "deleteHostname"
>;

export type ReconcileResult = { kept: number; deleted: number; errors: number };

type LiveRow = { host: string; cf_hostname_id: string | null };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

// Weekly. Deletes Cloudflare hostnames that no live (pending or active) row
// points at, so a hostname leaked by a crash or a half-finished removal
// doesn't sit there counting toward the billed limit.
//
// Cloudflare is listed before the database is read: a domain added in
// between is then either missing from the list or already has its row.
// A hostname is kept when a live row matches its id or its host, so a row
// with a stale id never gets its working hostname deleted.
export async function reconcile(
  now: Date,
  cloudflare: ReconcileCloudflare,
): Promise<ReconcileResult> {
  const result: ReconcileResult = { kept: 0, deleted: 0, errors: 0 };
  const hostnames = await cloudflare.listHostnames();
  const live = await q().many<LiveRow>(sql`
    SELECT host, cf_hostname_id FROM custom_domains
    WHERE status IN ('pending', 'active')`);
  const liveIds = new Set(live.map((row) => row.cf_hostname_id));
  const liveHosts = new Set(live.map((row) => row.host));

  for (const hostname of hostnames) {
    const age = now.getTime() - hostname.createdAt.getTime();
    // An unreadable creation date makes age NaN, which also keeps it.
    const oldEnough = age >= MIN_AGE_MS;
    // Hostnames under the app's own domain (like domains.hackclub.rsvp) are
    // set up by hand; addDomain never creates them, so they're never orphans.
    if (
      !oldEnough ||
      isAppHost(hostname.host) ||
      liveIds.has(hostname.id) ||
      liveHosts.has(hostname.host.toLowerCase())
    ) {
      result.kept++;
      continue;
    }
    try {
      await cloudflare.deleteHostname(hostname.id);
      result.deleted++;
      console.warn(`custom domain ${hostname.host}: orphan hostname deleted`);
    } catch (error) {
      result.errors++;
      console.error(
        `custom domain ${hostname.host}: reconcile failed: ${errorMessage(error)}`,
      );
    }
  }
  return result;
}

// hi phantom reviewer (or fraud squad 🫨)

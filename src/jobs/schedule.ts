import { schedule } from "node-cron";
import type { Cloudflare } from "@/lib/cloudflare";
import { expireAndWarn } from "@/jobs/expire-domains";
import { pollPending } from "@/jobs/poll-domains";
import { reconcile } from "@/jobs/reconcile-domains";
import { forgetOldHits } from "@/lib/ratelimit";
import { backfillSlackNames } from "@/lib/users";

// UTC so schedules don't shift with the server's time zone. noOverlap skips
// a run while the previous one is still going (a slow Cloudflare can make a
// poll outlast its 5 minutes).
const OPTIONS = { timezone: "UTC", noOverlap: true } as const;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

export function startDomainJobs(cloudflare: Cloudflare): void {
  schedule(
    "*/5 * * * *",
    async () => {
      try {
        const result = await pollPending(new Date(), cloudflare);
        if (result.activated || result.failed || result.errors)
          console.log(
            `domains: poll activated ${result.activated}, failed ${result.failed}, errors ${result.errors}`,
          );
      } catch (error) {
        console.error(`domains: poll crashed: ${errorMessage(error)}`);
      }
    },
    { ...OPTIONS, name: "domains-poll" },
  );

  // Daily at 03:00 UTC.
  schedule(
    "0 3 * * *",
    async () => {
      try {
        const result = await expireAndWarn(new Date(), cloudflare);
        console.log(
          `domains: expiry removed ${result.removed}, warned ${result.warned}, errors ${result.errors}`,
        );
      } catch (error) {
        console.error(`domains: expiry crashed: ${errorMessage(error)}`);
      }
    },
    { ...OPTIONS, name: "domains-expire" },
  );

  // Sundays at 04:00 UTC, an hour after the daily expiry.
  schedule(
    "0 4 * * 0",
    async () => {
      try {
        const result = await reconcile(new Date(), cloudflare);
        console.log(
          `domains: reconcile kept ${result.kept}, deleted ${result.deleted}, errors ${result.errors}`,
        );
      } catch (error) {
        console.error(`domains: reconcile crashed: ${errorMessage(error)}`);
      }
    },
    { ...OPTIONS, name: "domains-reconcile" },
  );
}

// 50 lookups every 5 minutes stays far under Slack's users.info rate limit.
export function startSlackNameJob(): void {
  schedule(
    "*/5 * * * *",
    async () => {
      try {
        const filled = await backfillSlackNames();
        if (filled) console.log(`slack: filled in ${filled} Slack names`);
      } catch (error) {
        console.error(`slack: name backfill crashed: ${errorMessage(error)}`);
      }
    },
    { ...OPTIONS, name: "slack-names" },
  );
}

// Daily at 02:00 UTC. Every visitor's address makes rows here.
export function startRateLimitJob(): void {
  schedule(
    "0 2 * * *",
    async () => {
      try {
        await forgetOldHits();
      } catch (error) {
        console.error(`rate limits: cleanup crashed: ${errorMessage(error)}`);
      }
    },
    { ...OPTIONS, name: "rate-limits" },
  );
}

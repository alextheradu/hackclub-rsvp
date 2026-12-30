import {
  claimDue,
  markFailed,
  markSent,
  type OutboxChannel,
  type OutboxJob,
} from "@/lib/outbox";
import { queueFeedbackRequests, queueReminders } from "@/lib/reminders";

export type Sender = (job: OutboxJob) => Promise<void>;
export type Senders = Partial<Record<OutboxChannel, Sender>>;

export type RunResult = { sent: number; retried: number; dead: number };

// Senders mark errors that will never succeed with `retryable: false`
// (e.g. SlackError for user_not_found), so they skip the backoff.
function isPermanent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "retryable" in error &&
    error.retryable === false
  );
}

// together sends every claimed job at once, so a slow one doesn't hold up the
// others.
export async function runOutboxOnce(
  senders: Senders,
  limit = 20,
  together = false,
): Promise<RunResult> {
  const channels = (Object.keys(senders) as OutboxChannel[]).filter(
    (c) => senders[c],
  );
  const jobs = await claimDue(limit, channels);
  const result: RunResult = { sent: 0, retried: 0, dead: 0 };

  const run = async (job: OutboxJob) => {
    try {
      await senders[job.channel]!(job);
      await markSent(job.id);
      result.sent++;
    } catch (error) {
      const outcome = await markFailed(
        job,
        error,
        undefined,
        isPermanent(error),
      );
      if (outcome === "retry") {
        result.retried++;
      } else {
        result.dead++;
        // The only trace of a dead job otherwise lives in the database.
        const reason = (
          error instanceof Error ? error.message : String(error)
        ).slice(0, 500);
        const attempts = `${job.attempts} attempt${job.attempts === 1 ? "" : "s"}`;
        console.warn(
          `outbox: job ${job.id} ${job.channel}/${job.kind} dead after ${attempts}: ${reason}`,
        );
      }
    }
  };
  if (together) await Promise.all(jobs.map(run));
  else for (const job of jobs) await run(job);
  return result;
}

const globalForWorker = globalThis as unknown as {
  __outboxTimers?: NodeJS.Timeout[];
};

function every(intervalMs: number, run: () => Promise<RunResult>) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const { sent, retried, dead } = await run();
      if (retried || dead)
        console.warn(`outbox: ${sent} sent, ${retried} retrying, ${dead} dead`);
    } catch (error) {
      console.error("outbox: run failed", error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return timer;
}

// Webhooks go to servers organizers choose, which can be as slow as they
// like, so they run on their own and never hold up Slack.
export function startOutboxWorker(senders: Senders, intervalMs = 10_000): void {
  if (globalForWorker.__outboxTimers) return;
  const { webhook, ...rest } = senders;
  globalForWorker.__outboxTimers = [
    every(intervalMs, async () => {
      await queueReminders();
      await queueFeedbackRequests();
      return runOutboxOnce(rest);
    }),
    every(intervalMs, () => runOutboxOnce({ webhook }, 50, true)),
  ];
}

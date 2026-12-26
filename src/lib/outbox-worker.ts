import {
  claimDue,
  markFailed,
  markSent,
  release,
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

const PAUSE_MS = 60 * 60 * 1000;

// The provider is refusing the whole account, not this one message, so every
// other job would fail too and more tries only look worse.
// shortcut: only knows Zoho's wording, add the new provider's when switching.
function isAccountBlocked(error: unknown): boolean {
  return (
    error instanceof Error && /unusual sending activity/i.test(error.message)
  );
}

// paused maps a blocked channel to when it may be tried again.
export async function runOutboxOnce(
  senders: Senders,
  limit = 20,
  paused = new Map<OutboxChannel, number>(),
): Promise<RunResult> {
  const isPaused = (c: OutboxChannel) => (paused.get(c) ?? 0) > Date.now();
  const channels = (Object.keys(senders) as OutboxChannel[]).filter(
    (c) => senders[c] && !isPaused(c),
  );
  const jobs = await claimDue(limit, channels);
  const result: RunResult = { sent: 0, retried: 0, dead: 0 };

  for (const job of jobs) {
    if (isPaused(job.channel)) {
      await release(job.id);
      result.retried++;
      continue;
    }
    try {
      await senders[job.channel]!(job);
      await markSent(job.id);
      result.sent++;
    } catch (error) {
      if (isAccountBlocked(error)) {
        paused.set(job.channel, Date.now() + PAUSE_MS);
        await release(job.id);
        result.retried++;
        console.warn(
          `outbox: ${job.channel} paused for an hour, the provider blocked the account: ${(error as Error).message.slice(0, 500)}`,
        );
        continue;
      }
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
  }
  return result;
}

const globalForWorker = globalThis as unknown as {
  __outboxTimer?: NodeJS.Timeout;
};

export function startOutboxWorker(senders: Senders, intervalMs = 10_000): void {
  if (globalForWorker.__outboxTimer) return;
  let running = false;
  const paused = new Map<OutboxChannel, number>();
  globalForWorker.__outboxTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await queueReminders();
      await queueFeedbackRequests();
      const { sent, retried, dead } = await runOutboxOnce(
        senders,
        undefined,
        paused,
      );
      if (retried || dead)
        console.warn(`outbox: ${sent} sent, ${retried} retrying, ${dead} dead`);
    } catch (error) {
      console.error("outbox: run failed", error);
    } finally {
      running = false;
    }
  }, intervalMs);
  globalForWorker.__outboxTimer.unref();
}

import { getPool, q, sql, type Queryable } from "@/lib/db";
import { nextAttemptDelayMs } from "@/lib/outbox-backoff";

export type OutboxChannel = "email" | "slack" | "webhook";

export type OutboxJob = {
  id: number;
  channel: OutboxChannel;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
};

export type EnqueueInput = {
  channel: OutboxChannel;
  kind: string;
  payload: Record<string, unknown>;
  dedupeKey?: string;
  runAfter?: Date;
};

const LEASE_SECONDS = 300;
// Of one webhook endpoint's jobs per run, so a slow one with a long queue
// leaves room for everyone else's.
const MAX_PER_ENDPOINT = 2;

export async function enqueue(
  db: Queryable,
  input: EnqueueInput,
): Promise<boolean> {
  const inserted = await q(db).exec(sql`
    INSERT INTO outbox (channel, kind, payload, dedupe_key, run_after)
    VALUES (${input.channel}, ${input.kind}, ${input.payload}, ${input.dedupeKey ?? null},
            coalesce(${input.runAfter ?? null}, now()))
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
  return inserted === 1;
}

export async function claimDue(
  limit: number,
  channels: readonly OutboxChannel[],
  db: Queryable = getPool(),
): Promise<OutboxJob[]> {
  if (channels.length === 0) return [];
  const rows = await q(db).many<{
    id: string;
    channel: OutboxChannel;
    kind: string;
    payload: Record<string, unknown>;
    attempts: number;
  }>(sql`
    UPDATE outbox SET attempts = attempts + 1,
                      run_after = now() + make_interval(secs => ${LEASE_SECONDS})
    WHERE id IN (
      SELECT o.id FROM outbox o
      JOIN (
        SELECT id, row_number() OVER (
          PARTITION BY COALESCE(payload->>'endpointId', id::text)
          ORDER BY run_after, id) AS turn
        FROM outbox
        WHERE status = 'pending' AND run_after <= now() AND channel = ANY(${channels}::text[])
      ) due ON due.id = o.id
      WHERE due.turn <= ${MAX_PER_ENDPOINT}
      ORDER BY o.run_after, o.id
      LIMIT ${limit}
      FOR UPDATE OF o SKIP LOCKED
    )
    RETURNING id, channel, kind, payload, attempts`);
  return rows.map((row) => ({
    id: Number(row.id),
    channel: row.channel,
    kind: row.kind,
    payload: row.payload,
    attempts: row.attempts,
  }));
}

export async function markSent(
  id: number,
  db: Queryable = getPool(),
): Promise<void> {
  await q(db).exec(sql`
    UPDATE outbox SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = ${id}`);
}

export async function markFailed(
  job: Pick<OutboxJob, "id" | "attempts">,
  error: unknown,
  db: Queryable = getPool(),
  permanent = false,
): Promise<"retry" | "dead"> {
  const message = (
    error instanceof Error ? error.message : String(error)
  ).slice(0, 500);
  const delayMs = permanent ? null : nextAttemptDelayMs(job.attempts);
  if (delayMs === null) {
    await q(db).exec(sql`
      UPDATE outbox SET status = 'failed', last_error = ${message} WHERE id = ${job.id}`);
    return "dead";
  }
  await q(db).exec(sql`
    UPDATE outbox SET last_error = ${message}, run_after = now() + make_interval(secs => ${delayMs / 1000})
    WHERE id = ${job.id}`);
  return "retry";
}

// Puts a claimed job back as if it had never been tried.
export async function release(
  id: number,
  db: Queryable = getPool(),
): Promise<void> {
  await q(db).exec(sql`
    UPDATE outbox SET attempts = attempts - 1, run_after = now() WHERE id = ${id}`);
}

export type DeadJobSummary = {
  channel: OutboxChannel;
  kind: string;
  lastError: string | null;
  count: number;
};

export async function summarizeDeadJobs(
  db: Queryable = getPool(),
): Promise<DeadJobSummary[]> {
  const rows = await q(db).many<{
    channel: OutboxChannel;
    kind: string;
    last_error: string | null;
    count: number;
  }>(sql`
    SELECT channel, kind, last_error, count(*)::int AS count
    FROM outbox WHERE status = 'failed'
    GROUP BY channel, kind, last_error
    ORDER BY count DESC, channel, kind
    LIMIT 20`);
  return rows.map((row) => ({
    channel: row.channel,
    kind: row.kind,
    lastError: row.last_error,
    count: row.count,
  }));
}

export function isOutboxChannel(value: string): value is OutboxChannel {
  return value === "email" || value === "slack" || value === "webhook";
}

// Retries dead jobs after their cause is fixed (e.g. the bot was missing from a
// channel). Jobs that fail again simply die again.
export async function requeueFailed(
  channels: readonly OutboxChannel[],
  db: Queryable = getPool(),
): Promise<number> {
  if (channels.length === 0) return 0;
  return q(db).exec(sql`
    UPDATE outbox SET status = 'pending', attempts = 0, last_error = NULL, run_after = now()
    WHERE status = 'failed' AND channel = ANY(${channels}::text[])`);
}

import { resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closePool, getPool } from "@/lib/db";
import { enqueue, type OutboxChannel, type OutboxJob } from "@/lib/outbox";
import { runOutboxOnce } from "@/lib/outbox-worker";
import { SlackError } from "@/lib/slack";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await closePool();
});

async function statuses() {
  const { rows } = await getPool().query(
    "SELECT channel, status, last_error FROM outbox ORDER BY id",
  );
  return rows;
}

describe("runOutboxOnce", () => {
  it("sends due jobs and marks them sent", async () => {
    await enqueue(getPool(), {
      channel: "email",
      kind: "rsvp_confirmed",
      payload: { rsvpId: 7 },
    });
    const seen: OutboxJob[] = [];
    const result = await runOutboxOnce({
      email: async (job) => void seen.push(job),
    });
    expect(result).toEqual({ sent: 1, retried: 0, dead: 0 });
    expect(seen[0].payload).toEqual({ rsvpId: 7 });
    expect((await statuses())[0].status).toBe("sent");
  });

  it("sends together when asked, so a slow one holds nobody up", async () => {
    for (let i = 0; i < 3; i++)
      await enqueue(getPool(), { channel: "webhook", kind: "k", payload: {} });
    let waiting = 0;
    let release = () => {};
    const all = new Promise<void>((resolve) => (release = resolve));
    // Each waits for the others: one after another, this would never finish.
    const webhook = async () => {
      if (++waiting === 3) release();
      await all;
    };
    expect(await runOutboxOnce({ webhook }, 20, new Map(), true)).toEqual({
      sent: 3,
      retried: 0,
      dead: 0,
    });
  });

  it("schedules a retry when the sender throws", async () => {
    await enqueue(getPool(), {
      channel: "email",
      kind: "rsvp_confirmed",
      payload: {},
    });
    const result = await runOutboxOnce({
      email: async () => {
        throw new Error("smtp timeout");
      },
    });
    expect(result).toEqual({ sent: 0, retried: 1, dead: 0 });
    const [row] = await statuses();
    expect(row.status).toBe("pending");
    expect(row.last_error).toBe("smtp timeout");
  });

  it("keeps going after one job fails", async () => {
    await enqueue(getPool(), {
      channel: "email",
      kind: "a",
      payload: { ok: false },
    });
    await enqueue(getPool(), {
      channel: "email",
      kind: "b",
      payload: { ok: true },
    });
    const result = await runOutboxOnce({
      email: async (job) => {
        if (!job.payload.ok) throw new Error("nope");
      },
    });
    expect(result).toEqual({ sent: 1, retried: 1, dead: 0 });
  });

  it("fails a job straight away when the error is not retryable", async () => {
    await enqueue(getPool(), {
      channel: "slack",
      kind: "rsvp_confirmed",
      payload: {},
    });
    const result = await runOutboxOnce({
      slack: async () => {
        throw new SlackError("user_not_found", false);
      },
    });
    expect(result).toEqual({ sent: 0, retried: 0, dead: 1 });
    const { rows } = await getPool().query(
      "SELECT attempts, status, last_error FROM outbox",
    );
    expect(rows[0]).toEqual({
      attempts: 1,
      status: "failed",
      last_error: "slack: user_not_found",
    });
  });

  it("logs why a job died, so it shows up without database access", async () => {
    await enqueue(getPool(), {
      channel: "slack",
      kind: "organizer_invite",
      payload: {},
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await runOutboxOnce({
        slack: async () => {
          throw new SlackError("not_in_channel", false);
        },
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /^outbox: job \d+ slack\/organizer_invite dead after 1 attempt: slack: not_in_channel$/,
        ),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("does not log jobs that will be retried", async () => {
    await enqueue(getPool(), {
      channel: "slack",
      kind: "rsvp_confirmed",
      payload: {},
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await runOutboxOnce({
        slack: async () => {
          throw new SlackError("ratelimited", true);
        },
      });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("still retries a retryable SlackError", async () => {
    await enqueue(getPool(), {
      channel: "slack",
      kind: "rsvp_confirmed",
      payload: {},
    });
    const result = await runOutboxOnce({
      slack: async () => {
        throw new SlackError("ratelimited", true);
      },
    });
    expect(result).toEqual({ sent: 0, retried: 1, dead: 0 });
    const [row] = await statuses();
    expect(row.status).toBe("pending");
    expect(row.last_error).toBe("slack: ratelimited");
  });

  it("leaves jobs alone when their channel has no sender", async () => {
    await enqueue(getPool(), { channel: "slack", kind: "dm", payload: {} });
    const result = await runOutboxOnce({ email: async () => {} });
    expect(result).toEqual({ sent: 0, retried: 0, dead: 0 });
    const { rows } = await getPool().query(
      "SELECT attempts, status FROM outbox",
    );
    expect(rows[0]).toEqual({ attempts: 0, status: "pending" });
  });

  describe("when the mail provider blocks the whole account", () => {
    const blocked = () => {
      throw new Error(
        "Message failed: 550 5.4.6 Unusual sending activity detected.",
      );
    };

    async function queue(channel: OutboxChannel, count: number) {
      for (let i = 0; i < count; i++)
        await enqueue(getPool(), {
          channel,
          kind: "event_changed",
          payload: {},
        });
    }

    it("stops after one try and costs no job an attempt", async () => {
      await queue("email", 3);
      await queue("slack", 1);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const email = vi.fn(async () => blocked());
      const slack = vi.fn(async () => {});
      const paused = new Map<OutboxChannel, number>();
      try {
        expect(await runOutboxOnce({ email, slack }, 20, paused)).toEqual({
          sent: 1,
          retried: 3,
          dead: 0,
        });
        // Still paused, so the next run doesn't touch the provider.
        expect(await runOutboxOnce({ email, slack }, 20, paused)).toEqual({
          sent: 0,
          retried: 0,
          dead: 0,
        });
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        warn.mockRestore();
      }
      expect(email).toHaveBeenCalledTimes(1);
      expect(slack).toHaveBeenCalledTimes(1);
      const { rows } = await getPool().query(
        "SELECT attempts, status FROM outbox WHERE channel = 'email'",
      );
      expect(rows).toEqual(Array(3).fill({ attempts: 0, status: "pending" }));
    });

    it("sends the waiting jobs once the pause is over", async () => {
      await queue("email", 2);
      const paused = new Map<OutboxChannel, number>();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await runOutboxOnce({ email: async () => blocked() }, 20, paused);
      } finally {
        warn.mockRestore();
      }
      const waitMs = paused.get("email")! - Date.now();
      expect(waitMs).toBeGreaterThan(59 * 60_000);
      expect(waitMs).toBeLessThanOrEqual(60 * 60_000);

      paused.set("email", Date.now() - 1);
      const result = await runOutboxOnce({ email: async () => {} }, 20, paused);
      expect(result).toEqual({ sent: 2, retried: 0, dead: 0 });
    });
  });
});

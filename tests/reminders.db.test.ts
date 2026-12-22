import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { queueFeedbackRequests, queueReminders } from "@/lib/reminders";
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

async function setup(
  startsIn: string,
  rsvpAge = "3 days",
  status = "confirmed",
) {
  const pool = getPool();
  const user = await pool.query(
    "INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@example.com') RETURNING id",
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const event = await pool.query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
     VALUES (now(), $1, 'my-event', 'My Event', now() + $2::interval, 'ysws') RETURNING id`,
    [org.rows[0].id, startsIn],
  );
  const rsvp = await pool.query(
    `INSERT INTO rsvps (event_id, user_id, status, status_changed_at)
     VALUES ($1, $2, $3, now() - $4::interval) RETURNING id`,
    [event.rows[0].id, user.rows[0].id, status, rsvpAge],
  );
  return { eventId: Number(event.rows[0].id), rsvpId: Number(rsvp.rows[0].id) };
}

describe("queueReminders", () => {
  it("queues one email and one Slack reminder for an event starting within 24 hours", async () => {
    await setup("12 hours");
    expect(await queueReminders()).toBe(2);
    expect(await queueReminders()).toBe(0);
  });

  it("queues email and Slack jobs pointing at the rsvp", async () => {
    const { rsvpId } = await setup("12 hours");
    await queueReminders();
    const { rows } = await getPool().query(
      "SELECT channel, kind, payload, status FROM outbox ORDER BY channel",
    );
    expect(rows).toEqual([
      {
        channel: "email",
        kind: "event_reminder",
        payload: { rsvpId },
        status: "pending",
      },
      {
        channel: "slack",
        kind: "event_reminder",
        payload: { rsvpId },
        status: "pending",
      },
    ]);
  });

  it("waits until the event is less than 24 hours away", async () => {
    await setup("2 days");
    expect(await queueReminders()).toBe(0);
  });

  it("skips events that already started", async () => {
    await setup("-1 hour");
    expect(await queueReminders()).toBe(0);
  });

  it("skips cancelled events", async () => {
    const { eventId } = await setup("12 hours");
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [eventId],
    );
    expect(await queueReminders()).toBe(0);
  });

  it("skips waitlisted and cancelled rsvps", async () => {
    await setup("12 hours", "3 days", "waitlisted");
    expect(await queueReminders()).toBe(0);
    await getPool().query("UPDATE rsvps SET status = 'cancelled'");
    expect(await queueReminders()).toBe(0);
  });

  it("skips people who rsvped or got promoted within the last day before the event", async () => {
    await setup("12 hours", "1 hour");
    expect(await queueReminders()).toBe(0);
  });
});

describe("queueFeedbackRequests", () => {
  // startsIn is relative to now, so "-5 hours" means it started 5 hours ago.
  async function ended(
    startsIn: string,
    opts: { endsIn?: string; enabled?: boolean; status?: string } = {},
  ) {
    const ctx = await setup(startsIn, "3 days", opts.status);
    await getPool().query(
      `UPDATE events SET feedback_enabled = $2,
              ends_at = CASE WHEN $3::interval IS NULL THEN NULL ELSE now() + $3::interval END
       WHERE id = $1`,
      [ctx.eventId, opts.enabled ?? true, opts.endsIn ?? null],
    );
    return ctx;
  }

  it("queues one email and one Slack request once, after the event ends", async () => {
    const { rsvpId } = await ended("-5 hours", { endsIn: "-1 hour" });
    expect(await queueFeedbackRequests()).toBe(2);
    expect(await queueFeedbackRequests()).toBe(0);
    const { rows } = await getPool().query(
      "SELECT channel, kind, payload FROM outbox ORDER BY channel",
    );
    expect(rows).toEqual([
      { channel: "email", kind: "feedback_request", payload: { rsvpId } },
      { channel: "slack", kind: "feedback_request", payload: { rsvpId } },
    ]);
  });

  it("waits for the end time, not the start", async () => {
    await ended("-5 hours", { endsIn: "1 hour" });
    expect(await queueFeedbackRequests()).toBe(0);
  });

  it("never asks about a YSWS with no end date, but does about an event under it", async () => {
    const { eventId } = await ended("-5 hours");
    expect(await queueFeedbackRequests()).toBe(0);
    await getPool().query(
      `WITH program AS (
         INSERT INTO events (published_at, org_id, slug, title, kind)
         SELECT now(), org_id, 'program', 'Program', 'ysws' FROM events WHERE id = $1
         RETURNING id
       )
       UPDATE events SET parent_id = (SELECT id FROM program) WHERE id = $1`,
      [eventId],
    );
    expect(await queueFeedbackRequests()).toBe(2);
  });

  it("treats an in-person event with no end as over 3 hours after it starts", async () => {
    await ended("-2 hours");
    await getPool().query("UPDATE events SET kind = 'irl'");
    expect(await queueFeedbackRequests()).toBe(0);
    await getPool().query(
      "UPDATE events SET starts_at = now() - interval '4 hours'",
    );
    expect(await queueFeedbackRequests()).toBe(2);
  });

  it("skips events that ended more than 2 days ago", async () => {
    await ended("-4 days", { endsIn: "-3 days" });
    expect(await queueFeedbackRequests()).toBe(0);
  });

  it("skips events with feedback off, cancelled events and undated events", async () => {
    const { eventId } = await ended("-5 hours", {
      endsIn: "-1 hour",
      enabled: false,
    });
    expect(await queueFeedbackRequests()).toBe(0);

    await getPool().query(
      "UPDATE events SET feedback_enabled = true, cancelled_at = now() WHERE id = $1",
      [eventId],
    );
    expect(await queueFeedbackRequests()).toBe(0);

    await getPool().query(
      "UPDATE events SET cancelled_at = NULL, starts_at = NULL, ends_at = NULL WHERE id = $1",
      [eventId],
    );
    expect(await queueFeedbackRequests()).toBe(0);
  });

  it("only asks confirmed attendees", async () => {
    await ended("-5 hours", { endsIn: "-1 hour", status: "waitlisted" });
    expect(await queueFeedbackRequests()).toBe(0);
  });
});

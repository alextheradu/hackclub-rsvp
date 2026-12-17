import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  FEEDBACK_COMMENT_MAX,
  getFeedbackSummary,
  saveFeedback,
} from "@/lib/feedback";
import { cancelRsvp, createRsvp } from "@/lib/rsvps";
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

async function makeUser(handle: string): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email) VALUES ($1, $2) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`],
  );
  return Number(rows[0].id);
}

async function setup(opts: { enabled?: boolean; capacity?: number } = {}) {
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const event = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity, feedback_enabled)
     VALUES (now(), $1, 'my-event', 'My Event', now() + interval '1 day', 'irl', $2, $3) RETURNING id`,
    [org.rows[0].id, opts.capacity ?? null, opts.enabled ?? true],
  );
  return Number(event.rows[0].id);
}

async function rsvp(eventId: number, handle: string): Promise<number> {
  const result = await createRsvp(eventId, await makeUser(handle));
  if ("error" in result) throw new Error(result.error);
  return result.id;
}

async function stored(rsvpId: number) {
  const { rows } = await getPool().query(
    "SELECT rating, comment FROM feedback WHERE rsvp_id = $1",
    [rsvpId],
  );
  return rows[0] ?? null;
}

describe("saveFeedback", () => {
  it("stores a rating with a trimmed comment", async () => {
    const id = await rsvp(await setup(), "a");
    expect(await saveFeedback(id, 5, "  Loved it  ")).toEqual({ ok: true });
    expect(await stored(id)).toEqual({ rating: 5, comment: "Loved it" });
  });

  it("stores a blank comment as null", async () => {
    const id = await rsvp(await setup(), "a");
    await saveFeedback(id, 3, "   ");
    expect(await stored(id)).toEqual({ rating: 3, comment: null });
  });

  it("overwrites an earlier answer", async () => {
    const id = await rsvp(await setup(), "a");
    await saveFeedback(id, 2, "meh");
    await saveFeedback(id, 4, null);
    expect(await stored(id)).toEqual({ rating: 4, comment: null });
  });

  it("rejects ratings outside 1 to 5 and overlong comments", async () => {
    const id = await rsvp(await setup(), "a");
    for (const rating of [0, 6, 2.5, Number.NaN]) {
      expect(await saveFeedback(id, rating, null)).toEqual({
        ok: false,
        reason: "rating",
      });
    }
    expect(
      await saveFeedback(id, 5, "x".repeat(FEEDBACK_COMMENT_MAX + 1)),
    ).toEqual({ ok: false, reason: "too_long" });
    expect(await stored(id)).toBeNull();
  });

  it("refuses when feedback is off for the event", async () => {
    const id = await rsvp(await setup({ enabled: false }), "a");
    expect(await saveFeedback(id, 5, null)).toEqual({
      ok: false,
      reason: "disabled",
    });
  });

  it("only accepts confirmed attendees", async () => {
    const eventId = await setup({ capacity: 1 });
    await rsvp(eventId, "a");
    const waitlisted = await rsvp(eventId, "b");
    expect(await saveFeedback(waitlisted, 5, null)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("refuses a cancelled RSVP or one that doesn't exist", async () => {
    const eventId = await setup();
    const user = await makeUser("a");
    const created = await createRsvp(eventId, user);
    if ("error" in created) throw new Error(created.error);
    await cancelRsvp(eventId, user);
    expect(await saveFeedback(created.id, 5, null)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await saveFeedback(999999, 5, null)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("getFeedbackSummary", () => {
  it("is empty before anyone answers", async () => {
    const eventId = await setup();
    expect(await getFeedbackSummary(eventId)).toEqual({
      count: 0,
      average: null,
      latest: [],
    });
  });

  it("averages every rating and lists the newest comments first", async () => {
    const eventId = await setup();
    const a = await rsvp(eventId, "a");
    const b = await rsvp(eventId, "b");
    const c = await rsvp(eventId, "c");
    await saveFeedback(a, 5, "Loved it");
    await saveFeedback(b, 4, null);
    await saveFeedback(c, 4, "Good snacks");

    const summary = await getFeedbackSummary(eventId);
    expect(summary.count).toBe(3);
    expect(summary.average).toBe(4.3);
    expect(summary.latest.map((x) => [x.rating, x.comment, x.email])).toEqual([
      [4, "Good snacks", "c@example.com"],
      [5, "Loved it", "a@example.com"],
    ]);
  });

  it("only counts answers for that event", async () => {
    const eventId = await setup();
    await saveFeedback(await rsvp(eventId, "a"), 5, null);
    expect((await getFeedbackSummary(eventId + 1)).count).toBe(0);
  });
});

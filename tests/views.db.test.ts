import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { cancelRsvp, createRsvp } from "@/lib/rsvps";
import { getViewStats, recordView } from "@/lib/views";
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

async function makeEvent(slug = "my-event"): Promise<number> {
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ($1, $1) RETURNING id",
    [`club-${slug}`],
  );
  const event = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
     VALUES (now(), $1, $2, 'My Event', now() + interval '30 days', 'irl') RETURNING id`,
    [org.rows[0].id, slug],
  );
  return Number(event.rows[0].id);
}

const NOW = new Date("2026-12-18T12:00:00Z");

describe("recordView and getViewStats", () => {
  it("starts at zero", async () => {
    const eventId = await makeEvent();
    expect(await getViewStats(eventId, NOW)).toEqual({
      visitors: 0,
      visitorsThisWeek: 0,
      rsvpsSinceFirstView: 0,
      droppedOut: 0,
    });
  });

  it("counts a visitor once a day, however often they load the page", async () => {
    const eventId = await makeEvent();
    await recordView(eventId, "2026-12-18", "ada");
    await recordView(eventId, "2026-12-18", "ada");
    await recordView(eventId, "2026-12-18", "bob");
    expect((await getViewStats(eventId, NOW)).visitors).toBe(2);
  });

  it("counts someone again on another day, and only the last 7 days as this week", async () => {
    const eventId = await makeEvent();
    await recordView(eventId, "2026-12-18", "ada");
    await recordView(eventId, "2026-12-12", "ada");
    await recordView(eventId, "2026-12-11", "ada");
    await recordView(eventId, "2026-11-01", "ada");
    const stats = await getViewStats(eventId, NOW);
    expect(stats.visitors).toBe(4);
    expect(stats.visitorsThisWeek).toBe(2);
  });

  it("keeps events apart", async () => {
    const eventId = await makeEvent();
    const other = await makeEvent("other");
    await recordView(other, "2026-12-18", "ada");
    expect((await getViewStats(eventId, NOW)).visitors).toBe(0);
  });

  it("counts people who left, and only RSVPs made since the first view", async () => {
    const eventId = await makeEvent();
    const [early, stays, leaves] = await Promise.all(
      ["early", "stays", "leaves"].map(makeUser),
    );
    for (const user of [early, stays, leaves]) {
      const result = await createRsvp(eventId, user);
      if ("error" in result) throw new Error(result.error);
    }
    await getPool().query(
      "UPDATE rsvps SET created_at = '2026-12-01T00:00:00Z' WHERE user_id = $1",
      [early],
    );
    await getPool().query(
      "UPDATE rsvps SET created_at = '2026-12-18T09:00:00Z' WHERE user_id <> $1",
      [early],
    );
    await cancelRsvp(eventId, leaves);
    await recordView(eventId, "2026-12-18", "ada");
    const stats = await getViewStats(eventId, NOW);
    expect(stats.rsvpsSinceFirstView).toBe(1);
    expect(stats.droppedOut).toBe(1);
  });

  it("goes when the event is deleted", async () => {
    const eventId = await makeEvent();
    await recordView(eventId, "2026-12-18", "ada");
    await getPool().query("DELETE FROM events WHERE id = $1", [eventId]);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM event_views",
    );
    expect(rows[0].n).toBe(0);
  });
});

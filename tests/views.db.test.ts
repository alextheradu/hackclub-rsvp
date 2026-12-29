import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { cancelRsvp, createRsvp } from "@/lib/rsvps";
import { getSources, getViewStats, recordView } from "@/lib/views";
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

  it("saves the day's first source, even when that was none", async () => {
    const eventId = await makeEvent();
    await recordView(eventId, "2026-12-17", "ada", "slack");
    await recordView(eventId, "2026-12-17", "ada", "email");
    await recordView(eventId, "2026-12-17", "bob");
    await recordView(eventId, "2026-12-17", "bob", "email");
    await recordView(eventId, "2026-12-18", "ada", "email");
    const { rows } = await getPool().query(
      "SELECT day::text, visitor, ref FROM event_views ORDER BY day, visitor",
    );
    expect(rows).toEqual([
      { day: "2026-12-17", visitor: "ada", ref: "slack" },
      { day: "2026-12-17", visitor: "bob", ref: null },
      { day: "2026-12-18", visitor: "ada", ref: "email" },
    ]);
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

describe("getSources", () => {
  it("counts visitors and live RSVPs per source, most RSVPs first", async () => {
    const eventId = await makeEvent();
    const other = await makeEvent("other");
    const day = "2026-12-18";
    await recordView(eventId, day, "ada", "poster");
    await recordView(eventId, day, "bob", "poster");
    await recordView(eventId, day, "cleo", "slack");
    await recordView(eventId, day, "dev", "email");
    await recordView(eventId, day, "elif");
    await recordView(other, day, "ada", "elsewhere");
    const users = await Promise.all(["a", "b", "c", "d"].map(makeUser));
    await createRsvp(eventId, users[0], {}, "slack");
    await createRsvp(eventId, users[1], {}, "button");
    await createRsvp(eventId, users[2], {}, "poster");
    await createRsvp(eventId, users[3]);
    await createRsvp(other, users[0], {}, "elsewhere");
    await cancelRsvp(eventId, users[2]);
    expect(await getSources(eventId)).toEqual([
      { ref: "slack", visitors: 1, rsvps: 1 },
      { ref: "button", visitors: 0, rsvps: 1 },
      { ref: "poster", visitors: 2, rsvps: 0 },
      { ref: "email", visitors: 1, rsvps: 0 },
    ]);
  });

  it("is empty without tags, and stops at ten when someone makes up lots", async () => {
    const eventId = await makeEvent();
    await recordView(eventId, "2026-12-18", "ada");
    expect(await getSources(eventId)).toEqual([]);
    for (let i = 0; i < 12; i++) {
      await recordView(eventId, "2026-12-18", `v${i}`, `made-up-${i}`);
    }
    expect(await getSources(eventId)).toHaveLength(10);
  });
});

describe("source tag columns (migration 032)", () => {
  it("adds an optional ref to views and RSVPs", async () => {
    const { rows } = await getPool().query(
      `SELECT table_name, data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'ref'
       ORDER BY table_name`,
    );
    const optional = {
      data_type: "text",
      is_nullable: "YES",
      column_default: null,
    };
    expect(rows).toEqual([
      { table_name: "event_views", ...optional },
      { table_name: "rsvps", ...optional },
    ]);
  });
});

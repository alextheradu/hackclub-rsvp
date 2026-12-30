import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { broadcastToAttendees } from "@/lib/event-broadcast";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { createRsvp } from "@/lib/rsvps";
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
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle],
  );
  return Number(rows[0].id);
}

async function setup(guests = 0) {
  const organizer = await makeUser("organizer");
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [org.rows[0].id, organizer],
  );
  const { rows } = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
     VALUES (now(), $1, 'my-event', 'My Event', '2030-06-01T18:00:00Z', 'irl')
     RETURNING id`,
    [org.rows[0].id],
  );
  const eventId = Number(rows[0].id);
  for (let i = 0; i < guests; i++) {
    const result = await createRsvp(eventId, await makeUser(`guest${i}`));
    if ("error" in result) throw new Error(result.error);
  }
  return { organizer, eventId };
}

async function queued(): Promise<number> {
  const { rows } = await getPool().query(
    "SELECT count(*)::int AS n FROM outbox WHERE kind = 'event_broadcast'",
  );
  return rows[0].n;
}

describe("broadcastToAttendees", () => {
  it("queues the message and says how many people get it", async () => {
    const { organizer, eventId } = await setup(2);
    expect(
      await broadcastToAttendees(organizer, eventId, "Doors at 6"),
    ).toEqual({ ok: true, done: "Sending to 2 people." });
    expect(await queued()).toBe(2);
  });

  it("says when nobody has RSVPed yet", async () => {
    const { organizer, eventId } = await setup();
    expect(await broadcastToAttendees(organizer, eventId, "Hello")).toEqual({
      ok: true,
      done: "Nobody has RSVPed yet, so nothing was sent.",
    });
  });

  it("sends to one group, and says when that group is empty", async () => {
    const { organizer, eventId } = await setup(2);
    await getPool().query(
      "UPDATE rsvps SET status = 'waitlisted' WHERE id = (SELECT min(id) FROM rsvps)",
    );
    expect(
      await broadcastToAttendees(organizer, eventId, "Soon", ["waitlisted"]),
    ).toEqual({ ok: true, done: "Sending to 1 person." });
    expect(await queued()).toBe(1);
    await getPool().query("UPDATE rsvps SET status = 'confirmed'");
    expect(
      await broadcastToAttendees(organizer, eventId, "Soon", ["waitlisted"]),
    ).toEqual({
      ok: true,
      done: "Nobody is in that group, so nothing was sent.",
    });
  });

  it("says when nobody picked that answer", async () => {
    const { organizer, eventId } = await setup(1);
    await getPool().query(
      `UPDATE events SET questions = '[{"id":"size","label":"Size","type":"select","options":["S","XL"]}]'`,
    );
    expect(
      await broadcastToAttendees(organizer, eventId, "Soon", undefined, {
        questionId: "size",
        answer: "XL",
      }),
    ).toEqual({
      ok: true,
      done: "Nobody is in that group, so nothing was sent.",
    });
  });

  it("asks for a message first", async () => {
    const { organizer, eventId } = await setup(1);
    expect(await broadcastToAttendees(organizer, eventId, "  ")).toEqual({
      ok: false,
      error: "Write a message first.",
    });
    expect(await queued()).toBe(0);
  });

  it("refuses an event the user doesn't organize", async () => {
    const { eventId } = await setup(1);
    const outsider = await makeUser("outsider");
    expect(await broadcastToAttendees(outsider, eventId, "Hi")).toEqual({
      ok: false,
      error: "Event not found.",
    });
    expect(await queued()).toBe(0);
  });

  it("allows 3 messages per event a day", async () => {
    const { organizer, eventId } = await setup(1);
    for (let i = 0; i < 3; i++) {
      await broadcastToAttendees(organizer, eventId, `Note ${i}`);
    }
    expect(await broadcastToAttendees(organizer, eventId, "Note 4")).toEqual({
      ok: false,
      error: "You can send 3 messages per event per day. Try again tomorrow.",
    });
  });

  it("stops after 10 tries a minute, like the dashboard", async () => {
    const { organizer, eventId } = await setup(1);
    for (let i = 0; i < 10; i++) {
      await broadcastToAttendees(organizer, eventId, "");
    }
    expect(await broadcastToAttendees(organizer, eventId, "Hi")).toEqual({
      ok: false,
      error: RATE_LIMIT_MESSAGE,
    });
  });
});

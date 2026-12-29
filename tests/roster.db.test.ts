import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  getAnswerCounts,
  getRecentRsvps,
  getRoster,
  getRosterCounts,
  getRsvpDays,
} from "@/lib/roster";
import { parseQuestions } from "@/lib/questions";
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

async function makeUser(
  handle: string,
  slackId: string | null = null,
): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name, slack_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle, slackId],
  );
  return Number(rows[0].id);
}

async function setup(capacity: number | null = null) {
  const organizer = await makeUser("organizer");
  const outsider = await makeUser("outsider");
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [org.rows[0].id, organizer],
  );
  const event = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity)
     VALUES (now(), $1, 'my-event', 'My Event', now() + interval '7 days', 'ysws', $2) RETURNING id`,
    [org.rows[0].id, capacity],
  );
  return { organizer, outsider, eventId: Number(event.rows[0].id) };
}

describe("getRoster", () => {
  it("returns null for someone outside the event's org", async () => {
    const { outsider, eventId } = await setup();
    expect(await getRoster(outsider, eventId)).toBeNull();
  });

  it("returns null for an event that does not exist", async () => {
    const { organizer } = await setup();
    expect(await getRoster(organizer, 999999)).toBeNull();
  });

  it("returns an empty list when nobody has rsvped", async () => {
    const { organizer, eventId } = await setup();
    expect(await getRoster(organizer, eventId)).toEqual([]);
  });

  it("returns attendee details with numeric ids and dates", async () => {
    const { organizer, eventId } = await setup();
    const ada = await makeUser("ada", "U123");
    const created = await createRsvp(eventId, ada);
    const roster = await getRoster(organizer, eventId);
    expect(roster).toHaveLength(1);
    expect(roster![0]).toMatchObject({
      rsvpId: "id" in created ? created.id : -1,
      name: "ada",
      email: "ada@example.com",
      slackId: "U123",
      avatarUrl: null,
      status: "confirmed",
    });
    expect(typeof roster![0].rsvpId).toBe("number");
    expect(roster![0].rsvpedAt).toBeInstanceOf(Date);
  });

  it("includes the attendee's answers", async () => {
    const { organizer, eventId } = await setup();
    await getPool().query(
      `UPDATE events SET questions = '[{"id":"gh","label":"GitHub","type":"text"}]' WHERE id = $1`,
      [eventId],
    );
    await createRsvp(eventId, await makeUser("ada"), { gh: "octocat" });
    expect((await getRoster(organizer, eventId))![0].answers).toEqual({
      gh: "octocat",
    });
  });

  it("includes the attendee's Slack avatar", async () => {
    const { organizer, eventId } = await setup();
    const ada = await makeUser("ada", "U123");
    const avatar = "https://avatars.slack-edge.com/2026-01-01/ada_192.png";
    await getPool().query("UPDATE users SET avatar_url = $1 WHERE id = $2", [
      avatar,
      ada,
    ]);
    await createRsvp(eventId, ada);
    expect((await getRoster(organizer, eventId))![0].avatarUrl).toBe(avatar);
    expect((await getRecentRsvps(organizer, eventId))[0].avatarUrl).toBe(
      avatar,
    );
  });

  it("lists confirmed, then waitlisted, then cancelled, oldest first within each", async () => {
    const { organizer, eventId } = await setup(2);
    const [a, b, c, d] = [
      await makeUser("a"),
      await makeUser("b"),
      await makeUser("c"),
      await makeUser("d"),
    ];
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    await createRsvp(eventId, c);
    await createRsvp(eventId, d);
    await cancelRsvp(eventId, a);

    const roster = await getRoster(organizer, eventId);
    expect(roster!.map((r) => [r.name, r.status])).toEqual([
      ["b", "confirmed"],
      ["c", "confirmed"],
      ["d", "waitlisted"],
      ["a", "cancelled"],
    ]);
  });

  it("only includes rsvps for the requested event", async () => {
    const { organizer, eventId } = await setup();
    const other = await getPool().query(
      `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
       SELECT now(), org_id, 'other-event', 'Other', now() + interval '7 days', 'ysws' FROM events WHERE id = $1
       RETURNING id`,
      [eventId],
    );
    const ada = await makeUser("ada");
    await createRsvp(Number(other.rows[0].id), ada);
    expect(await getRoster(organizer, eventId)).toEqual([]);
  });
});

describe("getRoster filters", () => {
  async function seed() {
    const ctx = await setup(1);
    const ada = await makeUser("ada", "U_ADA");
    const bob = await makeUser("bob");
    const cat = await makeUser("cat");
    await createRsvp(ctx.eventId, ada);
    await createRsvp(ctx.eventId, bob);
    await createRsvp(ctx.eventId, cat);
    await cancelRsvp(ctx.eventId, cat);
    return ctx;
  }

  it("filters by status", async () => {
    const { organizer, eventId } = await seed();
    const roster = await getRoster(organizer, eventId, {
      status: "waitlisted",
    });
    expect(roster!.map((r) => r.name)).toEqual(["bob"]);
  });

  it("searches name case-insensitively", async () => {
    const { organizer, eventId } = await seed();
    const roster = await getRoster(organizer, eventId, { q: "ADA" });
    expect(roster!.map((r) => r.name)).toEqual(["ada"]);
  });

  it("shows and searches the Slack name instead of the Hack Club Auth name", async () => {
    const { organizer, eventId } = await seed();
    await getPool().query(
      "UPDATE users SET slack_name = 'countess' WHERE name = 'ada'",
    );
    const roster = await getRoster(organizer, eventId, { q: "count" });
    expect(roster!.map((r) => r.name)).toEqual(["countess"]);
    expect(await getRoster(organizer, eventId, { q: "ada@" })).toHaveLength(1);
    // "ada" still matches the email, so search on a name-only fragment.
    await getPool().query(
      "UPDATE users SET name = 'Augusta' WHERE slack_name = 'countess'",
    );
    expect(await getRoster(organizer, eventId, { q: "august" })).toEqual([]);
  });

  it("searches email and slack id", async () => {
    const { organizer, eventId } = await seed();
    expect(
      (await getRoster(organizer, eventId, { q: "bob@example" }))!.map(
        (r) => r.name,
      ),
    ).toEqual(["bob"]);
    expect(
      (await getRoster(organizer, eventId, { q: "u_ada" }))!.map((r) => r.name),
    ).toEqual(["ada"]);
  });

  it("treats % in the search as a literal character", async () => {
    const { organizer, eventId } = await seed();
    expect(await getRoster(organizer, eventId, { q: "%" })).toEqual([]);
  });

  it("combines status and search", async () => {
    const { organizer, eventId } = await seed();
    expect(
      await getRoster(organizer, eventId, { status: "confirmed", q: "bob" }),
    ).toEqual([]);
  });

  it("still returns null for an outsider when filtering", async () => {
    const { outsider, eventId } = await seed();
    expect(
      await getRoster(outsider, eventId, { status: "confirmed" }),
    ).toBeNull();
  });
});

describe("getRosterCounts", () => {
  async function seed() {
    const ctx = await setup(1);
    const ada = await makeUser("ada", "U_ADA");
    const bob = await makeUser("bob");
    const cat = await makeUser("cat");
    await createRsvp(ctx.eventId, ada);
    await createRsvp(ctx.eventId, bob);
    await createRsvp(ctx.eventId, cat);
    await cancelRsvp(ctx.eventId, cat);
    return ctx;
  }

  it("counts every status", async () => {
    const { organizer, eventId } = await seed();
    expect(await getRosterCounts(organizer, eventId)).toEqual({
      all: 3,
      confirmed: 1,
      waitlisted: 1,
      cancelled: 1,
    });
  });

  it("applies the search", async () => {
    const { organizer, eventId } = await seed();
    expect(await getRosterCounts(organizer, eventId, "bob")).toEqual({
      all: 1,
      confirmed: 0,
      waitlisted: 1,
      cancelled: 0,
    });
  });

  it("returns zeros for an event with no RSVPs", async () => {
    const { organizer, eventId } = await setup();
    expect(await getRosterCounts(organizer, eventId)).toEqual({
      all: 0,
      confirmed: 0,
      waitlisted: 0,
      cancelled: 0,
    });
  });

  it("returns null for someone outside the event's org", async () => {
    const { outsider, eventId } = await seed();
    expect(await getRosterCounts(outsider, eventId)).toBeNull();
  });
});

describe("getRecentRsvps", () => {
  it("returns live RSVPs newest first, up to the limit", async () => {
    const { organizer, eventId } = await setup();
    const names = ["a", "b", "c", "d"];
    for (const [i, name] of names.entries()) {
      const id = await makeUser(name);
      await getPool().query(
        "INSERT INTO rsvps (event_id, user_id, status, created_at) VALUES ($1, $2, $3, now() - make_interval(mins => $4))",
        [eventId, id, name === "c" ? "cancelled" : "confirmed", 10 - i],
      );
    }
    const recent = await getRecentRsvps(organizer, eventId, 2);
    expect(recent.map((r) => r.name)).toEqual(["d", "b"]);
  });

  it("returns nothing to someone outside the event's org", async () => {
    const { outsider, eventId } = await setup();
    const guest = await makeUser("guest");
    await createRsvp(eventId, guest);
    expect(await getRecentRsvps(outsider, eventId)).toEqual([]);
  });
});

describe("getRsvpDays", () => {
  async function rsvpAt(
    eventId: number,
    name: string,
    at: string,
    status = "confirmed",
  ) {
    const id = await makeUser(name);
    await getPool().query(
      "INSERT INTO rsvps (event_id, user_id, status, created_at) VALUES ($1, $2, $3, $4)",
      [eventId, id, status, at],
    );
  }

  it("counts live RSVPs per day in the event's timezone", async () => {
    const { organizer, eventId } = await setup();
    await getPool().query(
      "UPDATE events SET timezone = 'America/New_York' WHERE id = $1",
      [eventId],
    );
    await rsvpAt(eventId, "a", "2026-11-03T15:00:00Z");
    await rsvpAt(eventId, "b", "2026-11-04T03:30:00Z"); // 10:30pm on Nov 3 in New York
    await rsvpAt(eventId, "c", "2026-11-04T15:00:00Z");
    await rsvpAt(eventId, "d", "2026-11-04T16:00:00Z", "cancelled");
    expect(await getRsvpDays(organizer, eventId)).toEqual([
      { day: "2026-11-03", count: 2 },
      { day: "2026-11-04", count: 1 },
    ]);
  });

  // The chart draws these against capacity, which the waitlist is beyond.
  it("leaves the waitlist out", async () => {
    const { organizer, eventId } = await setup();
    await rsvpAt(eventId, "a", "2026-11-03T15:00:00Z");
    await rsvpAt(eventId, "b", "2026-11-03T16:00:00Z", "waitlisted");
    expect(await getRsvpDays(organizer, eventId)).toEqual([
      { day: "2026-11-03", count: 1 },
    ]);
  });

  it("returns nothing to someone outside the event's org", async () => {
    const { outsider, eventId } = await setup();
    await rsvpAt(eventId, "a", "2026-11-03T15:00:00Z");
    expect(await getRsvpDays(outsider, eventId)).toEqual([]);
  });

  // Regression: "+0530" passes the Intl check on the event form, but Postgres
  // AT TIME ZONE throws on it, which broke the Overview tab.
  it("handles timezones Postgres does not recognize", async () => {
    const { organizer, eventId } = await setup();
    await getPool().query(
      "UPDATE events SET timezone = '+0530' WHERE id = $1",
      [eventId],
    );
    await rsvpAt(eventId, "a", "2026-11-03T20:00:00Z"); // 1:30am Nov 4 in India
    expect(await getRsvpDays(organizer, eventId)).toEqual([
      { day: "2026-11-04", count: 1 },
    ]);
  });
});

describe("getAnswerCounts", () => {
  const questions = parseQuestions([
    { id: "size", label: "Shirt size", type: "select", options: ["S", "XL"] },
    { id: "note", label: "Note", type: "text" },
  ]);

  async function answered() {
    const { organizer, outsider, eventId } = await setup(2);
    await getPool().query("UPDATE events SET questions = $1 WHERE id = $2", [
      JSON.stringify(questions),
      eventId,
    ]);
    // The first two are going, the rest are on the waitlist.
    for (const [handle, size] of [
      ["a", "XL"],
      ["b", "XL"],
      ["c", "XL"],
      ["d", ""],
      ["e", "S"],
    ]) {
      await createRsvp(eventId, await makeUser(handle), { size, note: "XL" });
    }
    await getPool().query(
      "UPDATE rsvps SET status = 'cancelled' WHERE answers->>'size' = 'S'",
    );
    return { organizer, outsider, eventId };
  }

  it("counts who picked each option of each dropdown, leaving out cancelled RSVPs", async () => {
    const { organizer, eventId } = await answered();
    expect(await getAnswerCounts(organizer, eventId, questions)).toEqual([
      {
        id: "size",
        label: "Shirt size",
        options: [
          { answer: "S", confirmed: 0, waitlisted: 0 },
          { answer: "XL", confirmed: 2, waitlisted: 1 },
        ],
      },
    ]);
  });

  it("counts nothing for someone outside the event's org", async () => {
    const { outsider, eventId } = await answered();
    expect(
      (await getAnswerCounts(outsider, eventId, questions))[0].options,
    ).toEqual([
      { answer: "S", confirmed: 0, waitlisted: 0 },
      { answer: "XL", confirmed: 0, waitlisted: 0 },
    ]);
  });
});

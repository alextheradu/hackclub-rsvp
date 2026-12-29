import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  canHaveSubRsvps,
  canManageEvent,
  createEvent,
  createOrg,
  getEventById,
  getEventByKey,
  getEventBySlug,
  getTopLevelEventByKey,
  getPublishedEventBySlug,
  isEventSlugTaken,
  listEventsForUser,
  listPublicEvents,
  listSubRsvps,
  listOrgsForUser,
  type NewEvent,
} from "@/lib/events";
import { DEFAULT_THEME } from "@/lib/theme";
import { upsertUser } from "@/lib/users";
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

async function makeUser(sub = "ident!ada", email = "ada@example.com") {
  const { id } = await upsertUser({ sub, email });
  return id;
}

async function makeOrg(userId: number, slug = "club") {
  const result = await createOrg(userId, { name: "Club", slug });
  if (!result.ok) throw new Error(`org setup failed: ${result.reason}`);
  return result.id;
}

function eventInput(orgId: number, extra: Partial<NewEvent> = {}): NewEvent {
  return {
    orgId,
    slug: "my-event",
    title: "My Event",
    kind: "ysws",
    startsAt: new Date("2026-12-01T10:00:00Z"),
    ...extra,
  };
}

describe("createOrg", () => {
  it("creates the org and makes the creator its owner", async () => {
    const userId = await makeUser();
    const result = await createOrg(userId, {
      name: "Hack Club HQ",
      slug: "hack-club-hq",
    });
    expect(result).toMatchObject({ ok: true, id: expect.any(Number) });
    const { rows } = await getPool().query(
      "SELECT user_id, role FROM org_members WHERE org_id = $1",
      [(result as { id: number }).id],
    );
    expect(rows).toEqual([{ user_id: String(userId), role: "owner" }]);
  });

  it("rejects a blank name", async () => {
    const userId = await makeUser();
    expect(await createOrg(userId, { name: "   ", slug: "hq" })).toEqual({
      ok: false,
      reason: "name",
    });
  });

  it("applies the slug rules", async () => {
    const userId = await makeUser();
    expect(await createOrg(userId, { name: "X", slug: "Bad Slug" })).toEqual({
      ok: false,
      reason: "format",
    });
    expect(await createOrg(userId, { name: "X", slug: "admin" })).toEqual({
      ok: false,
      reason: "reserved",
    });
  });

  it("rejects a slug that is already taken", async () => {
    const userId = await makeUser();
    await makeOrg(userId, "taken-org");
    expect(
      await createOrg(userId, { name: "Again", slug: "taken-org" }),
    ).toEqual({
      ok: false,
      reason: "taken",
    });
  });

  it("leaves no half-created org behind when the slug is taken", async () => {
    const userId = await makeUser();
    await makeOrg(userId, "taken-org");
    await createOrg(userId, { name: "Again", slug: "taken-org" });
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM orgs",
    );
    expect(rows[0].n).toBe(1);
  });
});

describe("createEvent", () => {
  it("creates an event with sensible defaults", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const result = await createEvent(userId, eventInput(orgId));
    expect(result).toEqual({
      ok: true,
      id: expect.any(Number),
      slug: "my-event",
    });
    const { rows } = await getPool().query(
      "SELECT kind, timezone, requires_verification, cancelled_at FROM events WHERE slug = 'my-event'",
    );
    expect(rows[0]).toEqual({
      kind: "ysws",
      timezone: "UTC",
      requires_verification: false,
      cancelled_at: null,
    });
  });

  it("stores the optional fields for an irl event", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(
      userId,
      eventInput(orgId, {
        slug: "meetup-nyc",
        kind: "irl",
        timezone: "America/New_York",
        locationDisplay: "Brooklyn, NY",
        capacity: 40,
        endsAt: new Date("2026-12-01T12:00:00Z"),
      }),
    );
    const { rows } = await getPool().query(
      "SELECT kind, timezone, location_display, capacity FROM events WHERE slug = 'meetup-nyc'",
    );
    expect(rows[0]).toEqual({
      kind: "irl",
      timezone: "America/New_York",
      location_display: "Brooklyn, NY",
      capacity: 40,
    });
  });

  it("rejects a blank title", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    expect(
      await createEvent(userId, eventInput(orgId, { title: "  " })),
    ).toEqual({
      ok: false,
      reason: "title",
    });
  });

  it("rejects an event that ends before it starts", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const result = await createEvent(
      userId,
      eventInput(orgId, { endsAt: new Date("2026-11-30T10:00:00Z") }),
    );
    expect(result).toEqual({ ok: false, reason: "dates" });
  });

  it("applies the slug rules", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    expect(
      await createEvent(userId, eventInput(orgId, { slug: "ab" })),
    ).toEqual({
      ok: false,
      reason: "format",
    });
    expect(
      await createEvent(userId, eventInput(orgId, { slug: "events" })),
    ).toEqual({
      ok: false,
      reason: "reserved",
    });
  });

  it("rejects a slug that is already taken, even by another org", async () => {
    const ada = await makeUser();
    const grace = await makeUser("ident!grace", "grace@example.com");
    const adaOrg = await makeOrg(ada, "ada-club");
    const graceOrg = await makeOrg(grace, "grace-club");
    await createEvent(ada, eventInput(adaOrg));
    expect(await createEvent(grace, eventInput(graceOrg))).toEqual({
      ok: false,
      reason: "taken",
    });
  });

  it("refuses a user who is not a member of the org", async () => {
    const ada = await makeUser();
    const grace = await makeUser("ident!grace", "grace@example.com");
    const adaOrg = await makeOrg(ada);
    expect(await createEvent(grace, eventInput(adaOrg))).toEqual({
      ok: false,
      reason: "not_member",
    });
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM events",
    );
    expect(rows[0].n).toBe(0);
  });

  it("survives two simultaneous creates with the same slug", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const results = await Promise.all([
      createEvent(userId, eventInput(orgId)),
      createEvent(userId, eventInput(orgId)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, reason: "taken" },
    ]);
  });
});

describe("createEvent with a parent (sub-RSVP)", () => {
  async function setup() {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const parent = await createEvent(userId, eventInput(orgId));
    if (!parent.ok) throw new Error(`parent setup failed: ${parent.reason}`);
    const subInput = (extra: Partial<NewEvent> = {}) =>
      eventInput(orgId, { slug: "kickoff", parentId: parent.id, ...extra });
    return { userId, orgId, parentId: parent.id, subInput };
  }

  it("creates a sub-RSVP under a YSWS, of either kind", async () => {
    const { userId, parentId, subInput } = await setup();
    const result = await createEvent(userId, subInput());
    expect(result).toMatchObject({ ok: true, slug: "kickoff" });
    expect(
      await createEvent(userId, subInput({ slug: "meetup", kind: "irl" })),
    ).toMatchObject({ ok: true });
    const { rows } = await getPool().query(
      "SELECT parent_id FROM events WHERE slug IN ('kickoff', 'meetup')",
    );
    expect(rows.map((r) => Number(r.parent_id))).toEqual([parentId, parentId]);
  });

  it("lets the same name exist under two parents, but once per parent", async () => {
    const { userId, orgId, subInput } = await setup();
    const other = await createEvent(
      userId,
      eventInput(orgId, { slug: "other-ysws" }),
    );
    if (!other.ok) throw new Error("setup failed");
    expect(await createEvent(userId, subInput())).toMatchObject({ ok: true });
    expect(
      await createEvent(userId, subInput({ parentId: other.id })),
    ).toMatchObject({ ok: true });
    expect(await createEvent(userId, subInput())).toEqual({
      ok: false,
      reason: "taken",
    });
  });

  it("uses the sub-RSVP name rules, not the site's", async () => {
    const { userId, subInput } = await setup();
    expect(await createEvent(userId, subInput({ slug: "settings" }))).toEqual({
      ok: false,
      reason: "reserved",
    });
    expect(
      await createEvent(userId, subInput({ slug: "events" })),
    ).toMatchObject({ ok: true });
  });

  it("refuses a second level", async () => {
    const { userId, subInput } = await setup();
    const sub = await createEvent(userId, subInput());
    if (!sub.ok) throw new Error("setup failed");
    expect(
      await createEvent(userId, subInput({ slug: "deeper", parentId: sub.id })),
    ).toEqual({ ok: false, reason: "parent" });
  });

  it("refuses a parent that is an IRL event, cancelled, or missing", async () => {
    const { userId, orgId, parentId, subInput } = await setup();
    const irl = await createEvent(
      userId,
      eventInput(orgId, { slug: "a-meetup", kind: "irl" }),
    );
    if (!irl.ok) throw new Error("setup failed");
    expect(await createEvent(userId, subInput({ parentId: irl.id }))).toEqual({
      ok: false,
      reason: "parent",
    });
    expect(await createEvent(userId, subInput({ parentId: 999_999 }))).toEqual({
      ok: false,
      reason: "parent",
    });
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [parentId],
    );
    expect(await createEvent(userId, subInput())).toEqual({
      ok: false,
      reason: "parent",
    });
  });

  it("refuses a parent from another org, even for a member of both", async () => {
    const { userId, subInput } = await setup();
    const otherOrg = await makeOrg(userId, "other-club");
    expect(await createEvent(userId, subInput({ orgId: otherOrg }))).toEqual({
      ok: false,
      reason: "parent",
    });
  });

  it("refuses someone who doesn't organize the parent", async () => {
    const { subInput } = await setup();
    const grace = await makeUser("ident!grace", "grace@example.com");
    expect(await createEvent(grace, subInput())).toEqual({
      ok: false,
      reason: "not_member",
    });
    // Nor by naming their own org with someone else's parent.
    const graceOrg = await makeOrg(grace, "grace-club");
    expect(await createEvent(grace, subInput({ orgId: graceOrg }))).toEqual({
      ok: false,
      reason: "parent",
    });
  });
});

describe("listEventsForUser", () => {
  it("lists only events from the user's orgs, soonest first", async () => {
    const ada = await makeUser();
    const grace = await makeUser("ident!grace", "grace@example.com");
    const adaOrg = await makeOrg(ada, "ada-club");
    const graceOrg = await makeOrg(grace, "grace-club");
    await createEvent(
      ada,
      eventInput(adaOrg, {
        slug: "later",
        startsAt: new Date("2026-12-20T10:00:00Z"),
      }),
    );
    await createEvent(
      ada,
      eventInput(adaOrg, {
        slug: "sooner",
        startsAt: new Date("2026-12-02T10:00:00Z"),
      }),
    );
    await createEvent(grace, eventInput(graceOrg, { slug: "not-yours" }));

    const events = await listEventsForUser(ada);
    expect(events.map((e) => e.slug)).toEqual(["sooner", "later"]);
    expect(events[0]).toMatchObject({
      id: expect.any(Number),
      title: "My Event",
      kind: "ysws",
      orgName: "Club",
      cancelled: false,
    });
    expect(events[0].startsAt).toBeInstanceOf(Date);
  });

  it("marks cancelled events", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(userId, eventInput(orgId));
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect((await listEventsForUser(userId))[0].cancelled).toBe(true);
  });

  it("includes capacity and live RSVP counts", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const created = await createEvent(
      userId,
      eventInput(orgId, { capacity: 50 }),
    );
    if (!created.ok) throw new Error("event setup failed");
    await createEvent(userId, eventInput(orgId, { slug: "empty-one" }));
    for (const [i, status] of [
      "confirmed",
      "confirmed",
      "waitlisted",
      "cancelled",
    ].entries()) {
      const guest = await makeUser(`ident!guest${i}`, `guest${i}@example.com`);
      await getPool().query(
        "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, $3)",
        [created.id, guest, status],
      );
    }

    const events = await listEventsForUser(userId);
    const full = events.find((e) => e.id === created.id);
    const empty = events.find((e) => e.slug === "empty-one");
    expect(full).toMatchObject({
      capacity: 50,
      confirmedCount: 2,
      waitlistedCount: 1,
      endsAt: null,
    });
    expect(empty).toMatchObject({
      capacity: null,
      confirmedCount: 0,
      waitlistedCount: 0,
    });
  });

  it("returns an empty list for a user with no orgs", async () => {
    const userId = await makeUser();
    expect(await listEventsForUser(userId)).toEqual([]);
  });

  it("leaves out orgs a site admin joined from the admin panel", async () => {
    const ada = await makeUser();
    const admin = await makeUser("ident!admin", "admin@example.com");
    const orgId = await makeOrg(ada);
    await createEvent(ada, eventInput(orgId));
    await getPool().query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'admin')",
      [orgId, admin],
    );
    expect(await listEventsForUser(admin)).toEqual([]);
    expect(await listOrgsForUser(admin)).toEqual([]);
  });
});

describe("listPublicEvents", () => {
  const NOW = new Date("2026-12-01T12:00:00Z");
  const past = "2026-11-20T12:00:00Z";
  const soon = "2026-12-05T12:00:00Z";
  const later = "2026-12-20T12:00:00Z";

  // A listed, published in-person event next week, unless told otherwise.
  async function add(slug: string, extra: Record<string, unknown> = {}) {
    const row = {
      org_id: 1,
      slug,
      title: slug,
      kind: "irl",
      starts_at: soon,
      published_at: past,
      listed: true,
      ...extra,
    };
    const { rows } = await getPool().query(
      `INSERT INTO events (${Object.keys(row).join(", ")})
       VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)}) RETURNING id`,
      Object.values(row),
    );
    return Number(rows[0].id);
  }

  const slugs = async () => (await listPublicEvents(NOW)).map((e) => e.slug);

  beforeEach(async () => {
    await makeOrg(await makeUser());
  });

  it("lists what people can still RSVP to, soonest first and undated last", async () => {
    await add("undated", { kind: "ysws", starts_at: null });
    await add("opens-later", { starts_at: later, rsvps_open_at: soon });
    await add("next-week");
    await add("running", { kind: "ysws", starts_at: past });
    expect(await slugs()).toEqual([
      "running",
      "next-week",
      "opens-later",
      "undated",
    ]);
  });

  it("leaves out everything else", async () => {
    await add("not-listed", { listed: false });
    await add("draft", { published_at: null });
    await add("cancelled", { cancelled_at: past });
    await add("over", { starts_at: past });
    await add("ended", { kind: "ysws", starts_at: null, ends_at: past });
    await add("closed-early", { rsvps_close_at: past });
    const program = await add("program", { kind: "ysws" });
    await add("kickoff", { kind: "ysws", parent_id: program });
    expect(await slugs()).toEqual(["program"]);
  });

  it("leaves out events with nobody but banned organizers", async () => {
    const id = await add("next-week");
    const ban = (banned: boolean) =>
      getPool().query(
        "UPDATE users SET banned_at = CASE WHEN $1 THEN now() END WHERE id = 1",
        [banned],
      );
    await ban(true);
    expect(await slugs()).toEqual([]);

    // A site admin who joined to look after it isn't its organizer.
    const other = await makeUser("ident!b", "b@example.com");
    const join = (role: string) =>
      getPool().query(
        `INSERT INTO org_members (org_id, user_id, role) VALUES (1, $1, $2)
         ON CONFLICT (org_id, user_id) DO UPDATE SET role = $2`,
        [other, role],
      );
    await join("admin");
    expect(await slugs()).toEqual([]);

    await join("owner");
    expect(await slugs()).toEqual(["next-week"]);

    // Added to just this event, not its organization.
    await getPool().query("DELETE FROM org_members WHERE user_id = $1", [
      other,
    ]);
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2)",
      [id, other],
    );
    expect(await slugs()).toEqual(["next-week"]);
  });

  it("gives only what a public page may show", async () => {
    const id = await add("next-week", {
      location_display: "Brooklyn, NY",
      online_url: "https://meet.example.com/secret",
      capacity: 5,
      timezone: "America/New_York",
    });
    expect(await listPublicEvents(NOW)).toEqual([
      {
        id,
        slug: "next-week",
        title: "next-week",
        kind: "irl",
        startsAt: new Date(soon),
        endsAt: null,
        timezone: "America/New_York",
        locationDisplay: "Brooklyn, NY",
        orgName: "Club",
      },
    ]);
  });
});

describe("listSubRsvps", () => {
  async function setup() {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const parent = await createEvent(userId, eventInput(orgId));
    if (!parent.ok) throw new Error("setup failed");
    const addSub = async (extra: Partial<NewEvent>) => {
      const sub = await createEvent(
        userId,
        eventInput(orgId, { parentId: parent.id, ...extra }),
      );
      if (!sub.ok) throw new Error(`sub setup failed: ${sub.reason}`);
      return sub.id;
    };
    return { userId, orgId, parentId: parent.id, addSub };
  }

  it("lists a parent's sub-RSVPs soonest first, undated last", async () => {
    const { userId, orgId, parentId, addSub } = await setup();
    await addSub({ slug: "no-date", startsAt: null });
    await addSub({ slug: "later", startsAt: new Date("2026-12-20T10:00:00Z") });
    await addSub({
      slug: "sooner",
      startsAt: new Date("2026-12-02T10:00:00Z"),
    });
    // Not this parent's: another YSWS's sub-RSVP and a top-level event.
    const other = await createEvent(
      userId,
      eventInput(orgId, { slug: "other-ysws" }),
    );
    if (!other.ok) throw new Error("setup failed");
    await createEvent(
      userId,
      eventInput(orgId, { slug: "elsewhere", parentId: other.id }),
    );

    const subs = await listSubRsvps(parentId);
    expect(subs.map((e) => e.slug)).toEqual(["sooner", "later", "no-date"]);
    expect(subs.map((e) => e.parentId)).toEqual([parentId, parentId, parentId]);
    // The organizer's own list carries the same link back to the program.
    const mine = await listEventsForUser(userId);
    expect(mine.find((e) => e.slug === "sooner")?.parentId).toBe(parentId);
    expect(mine.find((e) => e.id === parentId)?.parentId).toBeNull();
    expect(await listSubRsvps(other.id)).toHaveLength(1);
  });

  it("returns nothing for an event with no sub-RSVPs", async () => {
    const { parentId } = await setup();
    expect(await listSubRsvps(parentId)).toEqual([]);
  });

  it("carries each one's own counts and its draft and cancelled state", async () => {
    const { parentId, addSub } = await setup();
    const kickoff = await addSub({ slug: "kickoff", capacity: 5 });
    const finale = await addSub({
      slug: "finale",
      startsAt: new Date("2026-12-30T10:00:00Z"),
    });
    const ada = await makeUser("ident!a", "a@example.com");
    const bob = await makeUser("ident!b", "b@example.com");
    await getPool().query(
      `INSERT INTO rsvps (event_id, user_id, status) VALUES
         ($1, $3, 'confirmed'), ($1, $4, 'waitlisted'), ($2, $3, 'cancelled')`,
      [kickoff, finale, ada, bob],
    );
    await getPool().query(
      "UPDATE events SET published_at = now() WHERE id = $1",
      [kickoff],
    );
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [finale],
    );

    expect(await listSubRsvps(parentId)).toMatchObject([
      {
        id: kickoff,
        slug: "kickoff",
        orgName: "Club",
        capacity: 5,
        confirmedCount: 1,
        waitlistedCount: 1,
        published: true,
        cancelled: false,
      },
      {
        id: finale,
        confirmedCount: 0,
        waitlistedCount: 0,
        published: false,
        cancelled: true,
      },
    ]);
  });
});

describe("listOrgsForUser", () => {
  it("lists only the user's orgs, by name", async () => {
    const ada = await makeUser();
    const grace = await makeUser("ident!grace", "grace@example.com");
    await createOrg(ada, { name: "zebra club", slug: "zebra-club" });
    await createOrg(ada, { name: "Alpha Club", slug: "alpha-club" });
    await createOrg(grace, { name: "Not Yours", slug: "not-yours" });
    expect(await listOrgsForUser(ada)).toEqual([
      { id: expect.any(Number), name: "Alpha Club", slug: "alpha-club" },
      { id: expect.any(Number), name: "zebra club", slug: "zebra-club" },
    ]);
  });

  it("includes capacity and live RSVP counts", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const created = await createEvent(
      userId,
      eventInput(orgId, { capacity: 50 }),
    );
    if (!created.ok) throw new Error("event setup failed");
    await createEvent(userId, eventInput(orgId, { slug: "empty-one" }));
    for (const [i, status] of [
      "confirmed",
      "confirmed",
      "waitlisted",
      "cancelled",
    ].entries()) {
      const guest = await makeUser(`ident!guest${i}`, `guest${i}@example.com`);
      await getPool().query(
        "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, $3)",
        [created.id, guest, status],
      );
    }

    const events = await listEventsForUser(userId);
    const full = events.find((e) => e.id === created.id);
    const empty = events.find((e) => e.slug === "empty-one");
    expect(full).toMatchObject({
      capacity: 50,
      confirmedCount: 2,
      waitlistedCount: 1,
      endsAt: null,
    });
    expect(empty).toMatchObject({
      capacity: null,
      confirmedCount: 0,
      waitlistedCount: 0,
    });
  });

  it("returns an empty list for a user with no orgs", async () => {
    expect(await listOrgsForUser(await makeUser())).toEqual([]);
  });
});

describe("isEventSlugTaken", () => {
  it("is true only for slugs that exist", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(userId, eventInput(orgId, { slug: "already-here" }));
    expect(await isEventSlugTaken("already-here")).toBe(true);
    expect(await isEventSlugTaken("still-free")).toBe(false);
  });
});

describe("looking up events once sub-RSVPs share names", () => {
  // A sub-RSVP "kickoff" under my-ysws, made before a top-level "kickoff".
  async function setup() {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    const parent = await createEvent(
      userId,
      eventInput(orgId, { slug: "my-ysws" }),
    );
    if (!parent.ok) throw new Error("setup failed");
    const sub = await createEvent(
      userId,
      eventInput(orgId, {
        slug: "kickoff",
        title: "Sub kickoff",
        parentId: parent.id,
      }),
    );
    if (!sub.ok) throw new Error("setup failed");
    return { userId, orgId, parentId: parent.id, subId: sub.id };
  }

  it("finds a top-level event by its slug, never a sub-RSVP of that name", async () => {
    const { userId, orgId, subId } = await setup();
    expect(await getEventBySlug("kickoff")).toBeNull();
    const top = await createEvent(
      userId,
      eventInput(orgId, { slug: "kickoff", title: "Top kickoff" }),
    );
    if (!top.ok) throw new Error("setup failed");
    const found = await getEventBySlug("kickoff");
    expect(found).toMatchObject({ id: top.id, title: "Top kickoff" });
    expect(found?.id).not.toBe(subId);
  });

  it("finds a sub-RSVP by its parent's slug and its own", async () => {
    const { subId } = await setup();
    expect(await getEventBySlug("my-ysws", "kickoff")).toMatchObject({
      id: subId,
      slug: "kickoff",
      title: "Sub kickoff",
      parentSlug: "my-ysws",
      parentTitle: "My Event",
    });
    expect((await getEventBySlug("my-ysws"))?.parentSlug).toBeNull();
  });

  it("finds either kind by its id, and nothing for an unknown one", async () => {
    const { parentId, subId } = await setup();
    expect(await getEventById(parentId)).toMatchObject({
      id: parentId,
      slug: "my-ysws",
      parentSlug: null,
    });
    expect(await getEventById(subId)).toMatchObject({
      id: subId,
      slug: "kickoff",
      parentSlug: "my-ysws",
    });
    expect(await getEventById(subId + 1000)).toBeNull();
  });

  it("finds either kind by its dashboard key", async () => {
    const { parentId, subId } = await setup();
    expect((await getEventByKey("my-ysws"))?.id).toBe(parentId);
    expect((await getEventByKey("my-ysws.kickoff"))?.id).toBe(subId);
    expect(await getEventByKey("kickoff")).toBeNull();
    expect(await getEventByKey("my-ysws.nope")).toBeNull();
    expect(await getEventByKey("my-ysws.kickoff.x")).toBeNull();
  });

  it("finds only top-level events for settings a sub-RSVP doesn't have", async () => {
    const { parentId } = await setup();
    expect((await getTopLevelEventByKey("my-ysws"))?.id).toBe(parentId);
    expect(await getTopLevelEventByKey("my-ysws.kickoff")).toBeNull();
    expect(await getTopLevelEventByKey("nope")).toBeNull();
  });

  it("finds nothing for the wrong parent or a missing sub-RSVP", async () => {
    const { userId, orgId } = await setup();
    await createEvent(userId, eventInput(orgId, { slug: "other-ysws" }));
    await createEvent(userId, eventInput(orgId, { slug: "top-only" }));
    expect(await getEventBySlug("other-ysws", "kickoff")).toBeNull();
    expect(await getEventBySlug("no-such-ysws", "kickoff")).toBeNull();
    expect(await getEventBySlug("my-ysws", "nope")).toBeNull();
    // A top-level event is not a sub-RSVP of anything.
    expect(await getEventBySlug("my-ysws", "top-only")).toBeNull();
    expect(await getEventBySlug("my-ysws", "my-ysws")).toBeNull();
  });

  it("keeps a sub-RSVP from the public until it and its program are published", async () => {
    const { parentId, subId } = await setup();
    const publish = (id: number) =>
      getPool().query("UPDATE events SET published_at = now() WHERE id = $1", [
        id,
      ]);
    expect(await getPublishedEventBySlug("my-ysws", "kickoff")).toBeNull();
    // Published itself, but its program is still a draft.
    await publish(subId);
    expect(await getPublishedEventBySlug("my-ysws", "kickoff")).toBeNull();
    await publish(parentId);
    expect(await getPublishedEventBySlug("my-ysws", "kickoff")).toMatchObject({
      id: subId,
    });
    expect(await getPublishedEventBySlug("kickoff")).toBeNull();
  });

  it("keeps a draft sub-RSVP hidden under a published program", async () => {
    const { parentId } = await setup();
    await getPool().query(
      "UPDATE events SET published_at = now() WHERE id = $1",
      [parentId],
    );
    expect(await getPublishedEventBySlug("my-ysws")).not.toBeNull();
    expect(await getPublishedEventBySlug("my-ysws", "kickoff")).toBeNull();
  });

  it("only counts top-level events when checking a name is free", async () => {
    await setup();
    expect(await isEventSlugTaken("kickoff")).toBe(false);
    expect(await isEventSlugTaken("my-ysws")).toBe(true);
  });

  it("checks a sub-RSVP's name among its own program's sub-RSVPs", async () => {
    const { userId, orgId, parentId } = await setup();
    const other = await createEvent(
      userId,
      eventInput(orgId, { slug: "other-ysws" }),
    );
    if (!other.ok) throw new Error("setup failed");
    expect(await isEventSlugTaken("kickoff", parentId)).toBe(true);
    expect(await isEventSlugTaken("kickoff", other.id)).toBe(false);
    // A top-level name doesn't block the same name under a program.
    expect(await isEventSlugTaken("other-ysws", parentId)).toBe(false);
  });

  it("says which events can take sub-RSVPs", async () => {
    const { parentId } = await setup();
    const parent = await getEventBySlug("my-ysws");
    const sub = await getEventBySlug("my-ysws", "kickoff");
    if (!parent || !sub) throw new Error("setup failed");
    expect(parent.orgId).toBe(sub.orgId);
    expect(canHaveSubRsvps(parent)).toBe(true);
    expect(canHaveSubRsvps(sub)).toBe(false);
    expect(canHaveSubRsvps({ ...parent, kind: "irl" })).toBe(false);
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [parentId],
    );
    expect(canHaveSubRsvps((await getEventBySlug("my-ysws"))!)).toBe(false);
  });
});

describe("getEventBySlug", () => {
  it("returns the public fields of an event", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(
      userId,
      eventInput(orgId, {
        slug: "meetup-nyc",
        title: "Meetup NYC",
        kind: "irl",
        timezone: "America/New_York",
        description: "Pizza and hacking.",
        capacity: 40,
        locationDisplay: "Brooklyn, NY",
        onlineUrl: "https://meet.example.com/x",
        endsAt: new Date("2026-12-01T12:00:00Z"),
      }),
    );
    expect(await getEventBySlug("meetup-nyc")).toEqual({
      id: expect.any(Number),
      orgId: expect.any(Number),
      parentId: null,
      slug: "meetup-nyc",
      title: "Meetup NYC",
      kind: "irl",
      description: "Pizza and hacking.",
      startsAt: new Date("2026-12-01T10:00:00Z"),
      endsAt: new Date("2026-12-01T12:00:00Z"),
      timezone: "America/New_York",
      locationDisplay: "Brooklyn, NY",
      onlineUrl: "https://meet.example.com/x",
      website: null,
      capacity: 40,
      cancelled: false,
      published: false, // createEvent makes a draft
      orgName: "Club",
      slackChannelId: null,
      requiresVerification: false,
      feedbackEnabled: false,
      listed: false,
      rsvpsOpenAt: null,
      rsvpsCloseAt: null,
      theme: DEFAULT_THEME,
      questions: [],
      logoKey: null,
      fontKey: null,
      customHost: null,
      subsRequireParent: false,
      parentSlug: null,
      parentTitle: null,
      parentLogoKey: null,
    });
  });

  async function attachDomain(
    status: string,
    expires = "now() + interval '30 days'",
  ) {
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       SELECT id, 'rsvp.theirysws.org', $1, ${expires} FROM events`,
      [status],
    );
  }

  it("includes the event's active custom domain", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(userId, eventInput(orgId));
    await attachDomain("active");
    expect((await getEventBySlug("my-event"))?.customHost).toBe(
      "rsvp.theirysws.org",
    );
  });

  it.each([["pending"], ["failed"], ["removed"]])(
    "has no custom domain while it is %s",
    async (status) => {
      const userId = await makeUser();
      const orgId = await makeOrg(userId);
      await createEvent(userId, eventInput(orgId));
      await attachDomain(status);
      expect((await getEventBySlug("my-event"))?.customHost).toBeNull();
    },
  );

  it("has no custom domain once it has expired", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(userId, eventInput(orgId));
    await attachDomain("active", "now() - interval '1 minute'");
    expect((await getEventBySlug("my-event"))?.customHost).toBeNull();
  });

  it("uses the active domain when an older one was removed", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(userId, eventInput(orgId));
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       SELECT id, 'old.theirysws.org', 'removed', now() + interval '30 days'
       FROM events`,
    );
    await attachDomain("active");
    expect((await getEventBySlug("my-event"))?.customHost).toBe(
      "rsvp.theirysws.org",
    );
  });

  it("marks a cancelled event", async () => {
    const userId = await makeUser();
    const orgId = await makeOrg(userId);
    await createEvent(userId, eventInput(orgId));
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect((await getEventBySlug("my-event"))?.cancelled).toBe(true);
  });

  it("returns null for an unknown slug", async () => {
    expect(await getEventBySlug("nope-nope")).toBeNull();
  });
});

describe("canManageEvent", () => {
  it("is true only for members of the event's org", async () => {
    const ada = await makeUser();
    const grace = await makeUser("ident!grace", "grace@example.com");
    const orgId = await makeOrg(ada);
    const created = await createEvent(ada, eventInput(orgId));
    if (!created.ok) throw new Error("event setup failed");
    expect(await canManageEvent(ada, created.id)).toBe(true);
    expect(await canManageEvent(grace, created.id)).toBe(false);
    expect(await canManageEvent(ada, 999999)).toBe(false);
  });
});

import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  canManageEvent,
  createEvent,
  createOrg,
  getEventBySlug,
  isEventSlugTaken,
  listEventsForUser,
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
      theme: DEFAULT_THEME,
      questions: [],
      logoKey: null,
      fontKey: null,
      customHost: null,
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

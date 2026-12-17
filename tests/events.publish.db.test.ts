import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  createEvent,
  createOrg,
  getEventBySlug,
  getPublishedEventBySlug,
  listEventsForUser,
  publishEvent,
} from "@/lib/events";
import { createRsvp } from "@/lib/rsvps";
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

async function makeUser(handle: string) {
  const { id } = await upsertUser({
    sub: `ident!${handle}`,
    email: `${handle}@example.com`,
  });
  return id;
}

// An organizer with one freshly created event, plus someone outside the org.
async function setup() {
  const organizer = await makeUser("organizer");
  const outsider = await makeUser("outsider");
  const org = await createOrg(organizer, { name: "Club", slug: "club" });
  if (!org.ok) throw new Error(`org setup failed: ${org.reason}`);
  const eventId = await makeEvent(organizer, org.id, "my-event");
  return { organizer, outsider, orgId: org.id, eventId };
}

async function makeEvent(userId: number, orgId: number, slug: string) {
  const event = await createEvent(userId, {
    orgId,
    slug,
    title: "My Event",
    kind: "ysws",
    // In the future, so RSVPs aren't closed for having ended.
    startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  if (!event.ok) throw new Error(`event setup failed: ${event.reason}`);
  return event.id;
}

async function publishedAt(eventId: number): Promise<string | null> {
  const { rows } = await getPool().query(
    "SELECT published_at::text AS at FROM events WHERE id = $1",
    [eventId],
  );
  return rows[0].at;
}

describe("a new event", () => {
  it("starts as a draft only getEventBySlug can see", async () => {
    const { eventId } = await setup();
    expect(await publishedAt(eventId)).toBeNull();
    expect(await getPublishedEventBySlug("my-event")).toBeNull();
    expect(await getEventBySlug("my-event")).toMatchObject({
      id: eventId,
      published: false,
    });
  });
});

describe("publishEvent", () => {
  it("refuses someone outside the org and leaves the event a draft", async () => {
    const { outsider, eventId } = await setup();
    expect(await publishEvent(outsider, eventId)).toBe("not_member");
    expect(await publishedAt(eventId)).toBeNull();
    expect(await getPublishedEventBySlug("my-event")).toBeNull();
  });

  it("publishes for an organizer", async () => {
    const { organizer, eventId } = await setup();
    expect(await publishEvent(organizer, eventId)).toBe("ok");
    expect(await getPublishedEventBySlug("my-event")).toMatchObject({
      id: eventId,
      published: true,
    });
    expect(await getEventBySlug("my-event")).toMatchObject({ published: true });
  });

  it("is one-way: a second call changes nothing", async () => {
    const { organizer, eventId } = await setup();
    await publishEvent(organizer, eventId);
    const first = await publishedAt(eventId);
    expect(first).not.toBeNull();
    expect(await publishEvent(organizer, eventId)).toBe("already_published");
    expect(await publishedAt(eventId)).toBe(first);
  });
});

describe("createRsvp", () => {
  it("is closed for a draft and opens once published", async () => {
    const { organizer, outsider, eventId } = await setup();
    expect(await createRsvp(eventId, outsider, {})).toEqual({
      error: "closed",
    });
    expect((await getPool().query("SELECT 1 FROM rsvps")).rowCount).toBe(0);

    await publishEvent(organizer, eventId);
    expect(await createRsvp(eventId, outsider, {})).toMatchObject({
      status: "confirmed",
    });
    expect((await getPool().query("SELECT 1 FROM rsvps")).rowCount).toBe(1);
  });
});

describe("listEventsForUser", () => {
  it("says which events are published", async () => {
    const { organizer, orgId, eventId } = await setup();
    await makeEvent(organizer, orgId, "still-a-draft");
    await publishEvent(organizer, eventId);
    const events = await listEventsForUser(organizer);
    expect(
      Object.fromEntries(events.map((e) => [e.slug, e.published])),
    ).toEqual({ "my-event": true, "still-a-draft": false });
  });
});

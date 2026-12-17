import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { cancelEvent } from "@/lib/events";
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
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle],
  );
  return Number(rows[0].id);
}

async function setup(capacity: number | null = null) {
  const organizer = await makeUser("organizer");
  const outsider = await makeUser("outsider");
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const orgId = Number(org.rows[0].id);
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [orgId, organizer],
  );
  const event = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity)
     VALUES (now(), $1, 'my-event', 'My Event', now() + interval '7 days', 'ysws', $2) RETURNING id`,
    [orgId, capacity],
  );
  return { organizer, outsider, orgId, eventId: Number(event.rows[0].id) };
}

async function isCancelled(eventId: number): Promise<boolean> {
  const { rows } = await getPool().query(
    "SELECT cancelled_at FROM events WHERE id = $1",
    [eventId],
  );
  return rows[0].cancelled_at !== null;
}

async function cancellationEmails(channel = "email"): Promise<number[]> {
  const { rows } = await getPool().query(
    "SELECT payload FROM outbox WHERE kind = 'event_cancelled' AND channel = $1 ORDER BY id",
    [channel],
  );
  return rows.map((row) => Number(row.payload.rsvpId));
}

async function rsvpId(eventId: number, userId: number): Promise<number> {
  const { rows } = await getPool().query(
    "SELECT id FROM rsvps WHERE event_id = $1 AND user_id = $2",
    [eventId, userId],
  );
  return Number(rows[0].id);
}

describe("cancelEvent", () => {
  it("marks the event cancelled for an org member", async () => {
    const { organizer, eventId } = await setup();
    expect(await cancelEvent(organizer, eventId)).toBe("ok");
    expect(await isCancelled(eventId)).toBe(true);
  });

  it("rejects someone outside the event's org and leaves the event alone", async () => {
    const { outsider, eventId } = await setup();
    expect(await cancelEvent(outsider, eventId)).toBe("not_member");
    expect(await isCancelled(eventId)).toBe(false);
  });

  it("returns not_member for an event that does not exist", async () => {
    const { organizer } = await setup();
    expect(await cancelEvent(organizer, 999999)).toBe("not_member");
  });

  it("emails every confirmed and waitlisted attendee once", async () => {
    const { organizer, eventId } = await setup(1);
    const ada = await makeUser("ada");
    const bob = await makeUser("bob");
    await createRsvp(eventId, ada);
    await createRsvp(eventId, bob);

    await cancelEvent(organizer, eventId);

    expect(await cancellationEmails()).toEqual([
      await rsvpId(eventId, ada),
      await rsvpId(eventId, bob),
    ]);
  });

  it("queues a Slack DM for every confirmed and waitlisted attendee too", async () => {
    const { organizer, eventId } = await setup(1);
    const ada = await makeUser("ada");
    const bob = await makeUser("bob");
    await createRsvp(eventId, ada);
    await createRsvp(eventId, bob);

    await cancelEvent(organizer, eventId);

    expect(await cancellationEmails("slack")).toEqual([
      await rsvpId(eventId, ada),
      await rsvpId(eventId, bob),
    ]);
  });

  it("does not email people who already cancelled their rsvp", async () => {
    const { organizer, eventId } = await setup();
    const ada = await makeUser("ada");
    await createRsvp(eventId, ada);
    await cancelRsvp(eventId, ada);

    await cancelEvent(organizer, eventId);

    expect(await cancellationEmails()).toEqual([]);
  });

  it("does not email attendees of other events", async () => {
    const { organizer, orgId, eventId } = await setup();
    const other = await getPool().query(
      `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
       VALUES (now(), $1, 'other-event', 'Other', now() + interval '7 days', 'ysws') RETURNING id`,
      [orgId],
    );
    const ada = await makeUser("ada");
    await createRsvp(Number(other.rows[0].id), ada);

    await cancelEvent(organizer, eventId);

    expect(await cancellationEmails()).toEqual([]);
  });

  it("returns already_cancelled the second time and sends nothing new", async () => {
    const { organizer, eventId } = await setup();
    const ada = await makeUser("ada");
    await createRsvp(eventId, ada);

    expect(await cancelEvent(organizer, eventId)).toBe("ok");
    expect(await cancelEvent(organizer, eventId)).toBe("already_cancelled");
    expect(await cancellationEmails()).toHaveLength(1);
  });

  it("blocks new rsvps once cancelled", async () => {
    const { organizer, eventId } = await setup();
    await cancelEvent(organizer, eventId);
    expect(await createRsvp(eventId, await makeUser("ada"))).toEqual({
      error: "cancelled",
    });
  });
});

describe("cancelEvent on a program with sub-RSVPs", () => {
  async function setupSubs() {
    const base = await setup();
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       VALUES (now(), $1, $2, 'kickoff', 'Kickoff', now() + interval '7 days', 'ysws'),
              (now(), $1, $2, 'workshop', 'Workshop', now() + interval '8 days', 'ysws')
       RETURNING id`,
      [base.orgId, base.eventId],
    );
    const [kickoff, workshop] = rows.map((r) => Number(r.id));
    return { ...base, kickoff, workshop };
  }

  it("cancels every sub-RSVP too", async () => {
    const { organizer, eventId, kickoff, workshop } = await setupSubs();
    expect(await cancelEvent(organizer, eventId)).toBe("ok");
    expect(await isCancelled(kickoff)).toBe(true);
    expect(await isCancelled(workshop)).toBe(true);
    expect(await createRsvp(kickoff, await makeUser("ada"))).toEqual({
      error: "cancelled",
    });
  });

  it("tells someone in the program once, not again for each sub-RSVP", async () => {
    const { organizer, eventId, kickoff, workshop } = await setupSubs();
    const ada = await makeUser("ada");
    await createRsvp(eventId, ada);
    await createRsvp(kickoff, ada);
    await createRsvp(workshop, ada);

    await cancelEvent(organizer, eventId);

    expect(await cancellationEmails()).toEqual([await rsvpId(eventId, ada)]);
    expect(await cancellationEmails("slack")).toEqual([
      await rsvpId(eventId, ada),
    ]);
  });

  it("still tells someone who only joined sub-RSVPs, for each one", async () => {
    const { organizer, eventId, kickoff, workshop } = await setupSubs();
    const bob = await makeUser("bob");
    await createRsvp(kickoff, bob);
    await createRsvp(workshop, bob);
    // Left the program earlier, so only the sub-RSVP still counts.
    const cal = await makeUser("cal");
    await createRsvp(eventId, cal);
    await createRsvp(kickoff, cal);
    await cancelRsvp(eventId, cal);

    await cancelEvent(organizer, eventId);

    expect((await cancellationEmails()).sort()).toEqual(
      [
        await rsvpId(kickoff, bob),
        await rsvpId(workshop, bob),
        await rsvpId(kickoff, cal),
      ].sort(),
    );
  });

  it("sends nothing new for a sub-RSVP that was cancelled earlier", async () => {
    const { organizer, eventId, kickoff } = await setupSubs();
    const ada = await makeUser("ada");
    await createRsvp(kickoff, ada);
    await cancelEvent(organizer, kickoff);
    expect(await cancellationEmails()).toHaveLength(1);

    await cancelEvent(organizer, eventId);
    expect(await cancellationEmails()).toHaveLength(1);
  });

  it("leaves the program and its other sub-RSVPs alone when one sub-RSVP is cancelled", async () => {
    const { organizer, eventId, kickoff, workshop } = await setupSubs();
    expect(await cancelEvent(organizer, kickoff)).toBe("ok");
    expect(await isCancelled(eventId)).toBe(false);
    expect(await isCancelled(workshop)).toBe(false);
  });

  it("leaves another program's sub-RSVPs alone", async () => {
    const { organizer, orgId, eventId } = await setupSubs();
    const other = await getPool().query(
      `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
       VALUES (now(), $1, 'other-ysws', 'Other', now() + interval '7 days', 'ysws') RETURNING id`,
      [orgId],
    );
    const otherSub = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       VALUES (now(), $1, $2, 'kickoff', 'Kickoff', now() + interval '7 days', 'ysws') RETURNING id`,
      [orgId, other.rows[0].id],
    );
    await cancelEvent(organizer, eventId);
    expect(await isCancelled(Number(otherSub.rows[0].id))).toBe(false);
  });
});

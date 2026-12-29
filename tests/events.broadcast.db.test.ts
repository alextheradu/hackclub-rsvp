import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  BROADCAST_MAX_LENGTH,
  cancelEvent,
  queueBroadcast,
} from "@/lib/events";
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

async function broadcastJobs() {
  const { rows } = await getPool().query(
    `SELECT channel, (payload->>'rsvpId')::int AS rsvp_id, payload->>'message' AS message, dedupe_key
     FROM outbox WHERE kind = 'event_broadcast' ORDER BY id`,
  );
  return rows;
}

describe("queueBroadcast", () => {
  it("survives more sends at once than there are connections", async () => {
    const { organizer, eventId } = await setup();
    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        queueBroadcast(organizer, eventId, "Doors open at 6!"),
      ),
    );
    expect(results.some((r) => r.ok)).toBe(true);
    expect(results.some((r) => !r.ok && r.reason === "rate_limited")).toBe(
      true,
    );
  });

  it("queues an email and a Slack job for each confirmed and waitlisted person", async () => {
    const { organizer, eventId } = await setup(1);
    const [a, b, c] = [
      await makeUser("a"),
      await makeUser("b"),
      await makeUser("c"),
    ];
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    await createRsvp(eventId, c);
    await cancelRsvp(eventId, c);

    expect(
      await queueBroadcast(organizer, eventId, "  Doors open at 6!  "),
    ).toEqual({ ok: true, recipients: 2 });

    const jobs = await broadcastJobs();
    expect(jobs).toHaveLength(4);
    expect(jobs.every((j) => j.message === "Doors open at 6!")).toBe(true);
    expect(new Set(jobs.map((j) => j.channel))).toEqual(
      new Set(["email", "slack"]),
    );
  });

  it("reaches only the statuses asked for, never someone who cancelled", async () => {
    const { organizer, eventId } = await setup(1);
    const ids: number[] = [];
    for (const handle of ["going", "waiting", "waiting-too", "left"]) {
      const made = await createRsvp(eventId, await makeUser(handle));
      if ("error" in made) throw new Error(made.error);
      ids.push(made.id);
    }
    await getPool().query(
      "UPDATE rsvps SET status = 'cancelled' WHERE id = $1",
      [ids[3]],
    );
    const reached = async (message: string) => [
      ...new Set(
        (await broadcastJobs())
          .filter((job) => job.message === message)
          .map((job) => job.rsvp_id),
      ),
    ];

    expect(
      await queueBroadcast(organizer, eventId, "Door code", ["confirmed"]),
    ).toEqual({ ok: true, recipients: 1 });
    expect(await reached("Door code")).toEqual([ids[0]]);

    expect(
      await queueBroadcast(organizer, eventId, "Hang tight", ["waitlisted"]),
    ).toEqual({ ok: true, recipients: 2 });
    expect(await reached("Hang tight")).toEqual([ids[1], ids[2]]);
  });

  describe("by answer", () => {
    // Capacity 2: xl and small are going, xl-waiting is on the waitlist.
    async function shirts() {
      const { organizer, eventId } = await setup(2);
      const questions = [
        {
          id: "size",
          label: "Shirt size",
          type: "select",
          required: false,
          options: ["S", "XL"],
        },
        {
          id: "note",
          label: "Note",
          type: "text",
          required: false,
          options: [],
        },
      ];
      await getPool().query("UPDATE events SET questions = $1 WHERE id = $2", [
        JSON.stringify(questions),
        eventId,
      ]);
      const ids: number[] = [];
      for (const [handle, size] of [
        ["xl", "XL"],
        ["small", "S"],
        ["xl-waiting", "XL"],
        ["blank", ""],
      ]) {
        const made = await createRsvp(eventId, await makeUser(handle), {
          size,
          note: "XL",
        });
        if ("error" in made) throw new Error(made.error);
        ids.push(made.id);
      }
      return { organizer, eventId, xl: ids[0], xlWaiting: ids[2] };
    }
    const reached = async () => [
      ...new Set((await broadcastJobs()).map((job) => job.rsvp_id)),
    ];

    it("reaches only the people who picked that option", async () => {
      const { organizer, eventId, xl, xlWaiting } = await shirts();
      expect(
        await queueBroadcast(organizer, eventId, "XL is late", undefined, {
          questionId: "size",
          answer: "XL",
        }),
      ).toEqual({ ok: true, recipients: 2 });
      expect(await reached()).toEqual([xl, xlWaiting]);
    });

    it("narrows a status instead of replacing it", async () => {
      const { organizer, eventId, xlWaiting } = await shirts();
      expect(
        await queueBroadcast(organizer, eventId, "Hang on", ["waitlisted"], {
          questionId: "size",
          answer: "XL",
        }),
      ).toEqual({ ok: true, recipients: 1 });
      expect(await reached()).toEqual([xlWaiting]);
    });

    it("sends nothing for an unknown question or option, or one that isn't a dropdown", async () => {
      const { organizer, eventId } = await shirts();
      for (const answered of [
        { questionId: "gone", answer: "XL" },
        { questionId: "size", answer: "XXL" },
        { questionId: "size", answer: "" },
        { questionId: "note", answer: "XL" },
      ]) {
        expect(
          await queueBroadcast(organizer, eventId, "Hi", undefined, answered),
        ).toEqual({ ok: false, reason: "unknown_answer" });
      }
      expect(await broadcastJobs()).toEqual([]);
      // Four refusals, and the day's three messages are all still there.
      for (let i = 0; i < 3; i++) {
        expect((await queueBroadcast(organizer, eventId, `hi ${i}`)).ok).toBe(
          true,
        );
      }
    });
  });

  it("sends a second, identical broadcast instead of deduping it away", async () => {
    const { organizer, eventId } = await setup();
    await createRsvp(eventId, await makeUser("a"));
    await queueBroadcast(organizer, eventId, "Same text");
    await queueBroadcast(organizer, eventId, "Same text");
    expect(await broadcastJobs()).toHaveLength(4);
  });

  it("rejects empty, too long and profane messages without using the budget", async () => {
    const { organizer, eventId } = await setup();
    expect(await queueBroadcast(organizer, eventId, "   ")).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(
      await queueBroadcast(
        organizer,
        eventId,
        "x".repeat(BROADCAST_MAX_LENGTH + 1),
      ),
    ).toEqual({ ok: false, reason: "too_long" });
    expect(await queueBroadcast(organizer, eventId, "what the fuck")).toEqual({
      ok: false,
      reason: "profanity",
    });
    for (let i = 0; i < 3; i++) {
      expect((await queueBroadcast(organizer, eventId, `hi ${i}`)).ok).toBe(
        true,
      );
    }
  });

  it("allows 3 broadcasts per event per day", async () => {
    const { organizer, eventId } = await setup();
    for (let i = 0; i < 3; i++) {
      expect((await queueBroadcast(organizer, eventId, `hi ${i}`)).ok).toBe(
        true,
      );
    }
    expect(await queueBroadcast(organizer, eventId, "one more")).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  it("refuses non-members and cancelled events", async () => {
    const { organizer, outsider, eventId } = await setup();
    await createRsvp(eventId, await makeUser("a"));
    expect(await queueBroadcast(outsider, eventId, "hi")).toEqual({
      ok: false,
      reason: "not_member",
    });
    await cancelEvent(organizer, eventId);
    expect(await queueBroadcast(organizer, eventId, "hi")).toEqual({
      ok: false,
      reason: "cancelled",
    });
    expect(await broadcastJobs()).toEqual([]);
  });
});

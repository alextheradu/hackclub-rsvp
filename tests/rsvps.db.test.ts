import { resolve } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  cancelRsvp,
  cancelRsvpById,
  createRsvp,
  deleteRsvp,
  getMyStatuses,
  getRsvpSummary,
  letIn,
  listMyRsvps,
  removeGuest,
  setNotifications,
  updateAnswers,
} from "@/lib/rsvps";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await closePool();
});

async function makeAdmin(): Promise<number> {
  vi.stubEnv("ADMIN_EMAILS", "admin@example.com");
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, email_verified) VALUES ('ident!admin', 'admin@example.com', true) RETURNING id",
  );
  return Number(rows[0].id);
}

async function makeUsers(
  count: number,
  eligible: boolean | null = null,
): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < count; i++) {
    const { rows } = await getPool().query(
      "INSERT INTO users (hca_id, email, ysws_eligible) VALUES ($1, $2, $3) RETURNING id",
      [`ident!u${i}`, `u${i}@example.com`, eligible],
    );
    ids.push(Number(rows[0].id));
  }
  return ids;
}

async function makeEvent(
  opts: {
    capacity?: number | null;
    cancelled?: boolean;
    requiresVerification?: boolean;
    channel?: string | null;
    questions?: unknown[];
  } = {},
) {
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const event = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity, cancelled_at, requires_verification, slack_channel_id, questions)
     VALUES (now(), $1, 'my-event', 'My Event', now() + interval '7 days', 'ysws', $2, $3, $4, $5, $6) RETURNING id`,
    [
      org.rows[0].id,
      opts.capacity ?? null,
      opts.cancelled ? new Date() : null,
      opts.requiresVerification ?? false,
      opts.channel ?? null,
      JSON.stringify(opts.questions ?? []),
    ],
  );
  return { eventId: Number(event.rows[0].id), orgId: Number(org.rows[0].id) };
}

async function statuses(eventId: number): Promise<Record<string, number>> {
  const { rows } = await getPool().query(
    "SELECT status, count(*)::int AS n FROM rsvps WHERE event_id = $1 GROUP BY status",
    [eventId],
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

async function statusOf(
  eventId: number,
  userId: number,
): Promise<string | undefined> {
  const { rows } = await getPool().query(
    "SELECT status FROM rsvps WHERE event_id = $1 AND user_id = $2 AND status <> 'cancelled'",
    [eventId, userId],
  );
  return rows[0]?.status;
}

describe("createRsvp", () => {
  it("confirms everyone when there is no capacity", async () => {
    const { eventId } = await makeEvent({ capacity: null });
    const users = await makeUsers(3);
    for (const user of users) {
      expect(await createRsvp(eventId, user)).toMatchObject({
        status: "confirmed",
      });
    }
  });

  it("confirms the first N and waitlists the next", async () => {
    const { eventId } = await makeEvent({ capacity: 2 });
    const [a, b, c] = await makeUsers(3);
    expect(await createRsvp(eventId, a)).toMatchObject({ status: "confirmed" });
    expect(await createRsvp(eventId, b)).toMatchObject({ status: "confirmed" });
    expect(await createRsvp(eventId, c)).toMatchObject({
      status: "waitlisted",
    });
    expect(await statuses(eventId)).toEqual({ confirmed: 2, waitlisted: 1 });
  });

  it("returns the row id as a number", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    const result = await createRsvp(eventId, a);
    expect(result).toHaveProperty("id");
    expect(typeof (result as { id: number }).id).toBe("number");
  });

  it("never overbooks when 20 people RSVP at the same moment", async () => {
    const { eventId } = await makeEvent({ capacity: 5 });
    const users = await makeUsers(20);
    const results = await Promise.all(
      users.map((user) => createRsvp(eventId, user)),
    );
    expect(results.every((r) => "status" in r)).toBe(true);
    expect(await statuses(eventId)).toEqual({ confirmed: 5, waitlisted: 15 });
  });

  it("saves where the RSVP came from, and submitting again doesn't change it", async () => {
    const { eventId } = await makeEvent();
    const [a, b] = await makeUsers(2);
    await createRsvp(eventId, a, {}, "slack");
    await createRsvp(eventId, a, {}, "email");
    await createRsvp(eventId, b);
    const { rows } = await getPool().query("SELECT ref FROM rsvps ORDER BY id");
    expect(rows).toEqual([{ ref: "slack" }, { ref: null }]);
  });

  it("returns the existing RSVP when the same user submits twice", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a] = await makeUsers(1);
    const first = await createRsvp(eventId, a);
    const second = await createRsvp(eventId, a);
    expect(second).toEqual(first);
    expect(await statuses(eventId)).toEqual({ confirmed: 1 });
  });

  it("returns one RSVP when the same user double-clicks in parallel", async () => {
    const { eventId } = await makeEvent({ capacity: 5 });
    const [a] = await makeUsers(1);
    const results = await Promise.all([
      createRsvp(eventId, a),
      createRsvp(eventId, a),
      createRsvp(eventId, a),
    ]);
    expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(await statuses(eventId)).toEqual({ confirmed: 1 });
  });

  it("rejects a cancelled event", async () => {
    const { eventId } = await makeEvent({ cancelled: true });
    const [a] = await makeUsers(1);
    expect(await createRsvp(eventId, a)).toEqual({ error: "cancelled" });
  });

  it("rejects an event that has already ended or started and is closed", async () => {
    const { eventId } = await makeEvent();
    await getPool().query(
      "UPDATE events SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'",
    );
    const [a] = await makeUsers(1);
    expect(await createRsvp(eventId, a)).toEqual({ error: "closed" });
  });

  it("takes RSVPs after a YSWS with no end date starts, but not an in-person event", async () => {
    const { eventId } = await makeEvent();
    const [a, b] = await makeUsers(2);
    await getPool().query(
      "UPDATE events SET starts_at = now() - interval '1 day', ends_at = NULL",
    );
    expect(await createRsvp(eventId, a)).toMatchObject({ status: "confirmed" });
    await getPool().query("UPDATE events SET kind = 'irl'");
    expect(await createRsvp(eventId, b)).toEqual({ error: "closed" });
  });

  it("closes a YSWS's own event with no end date once it starts", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff call', now() - interval '1 day', 'ysws'
       FROM events WHERE id = $1 RETURNING id`,
      [eventId],
    );
    expect(await createRsvp(Number(rows[0].id), a)).toEqual({
      error: "closed",
    });
  });

  it("respects the organizer's RSVP open and close dates", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    const set = (open: string | null, close: string | null) =>
      getPool().query(
        `UPDATE events SET rsvps_open_at = now() + $1::interval,
                           rsvps_close_at = now() + $2::interval`,
        [open, close],
      );
    await set("1 hour", null);
    expect(await createRsvp(eventId, a)).toEqual({ error: "not_open" });
    await set(null, "-1 hour");
    expect(await createRsvp(eventId, a)).toEqual({ error: "closed" });
    expect(await statuses(eventId)).toEqual({});
    await set("-1 hour", "1 hour");
    expect(await createRsvp(eventId, a)).toMatchObject({ status: "confirmed" });
  });

  it("does not let an organizer RSVP to their own event", async () => {
    const { eventId, orgId } = await makeEvent();
    const [a] = await makeUsers(1);
    await getPool().query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [orgId, a],
    );
    expect(await createRsvp(eventId, a)).toEqual({ error: "own_event" });
  });

  it("requires ysws_eligible when the event requires verification", async () => {
    const { eventId } = await makeEvent({ requiresVerification: true });
    const [yes] = await makeUsers(1, true);
    expect(await createRsvp(eventId, yes)).toMatchObject({
      status: "confirmed",
    });
    await getPool().query("DELETE FROM users");
    const [no] = await makeUsers(1, false);
    expect(await createRsvp(eventId, no)).toEqual({ error: "not_eligible" });
    await getPool().query("DELETE FROM users");
    const [unknown] = await makeUsers(1, null);
    expect(await createRsvp(eventId, unknown)).toEqual({
      error: "not_eligible",
    });
  });

  it("ignores ysws_eligible when the event does not require verification", async () => {
    const { eventId } = await makeEvent({ requiresVerification: false });
    const [no] = await makeUsers(1, false);
    expect(await createRsvp(eventId, no)).toMatchObject({
      status: "confirmed",
    });
  });
});

describe("createRsvp with questions", () => {
  const questions = [
    { id: "gh", label: "GitHub", type: "text", required: true },
    { id: "coc", label: "I agree", type: "checkbox", required: false },
  ];

  async function answersOf(id: number): Promise<unknown> {
    const { rows } = await getPool().query(
      "SELECT answers FROM rsvps WHERE id = $1",
      [id],
    );
    return rows[0].answers;
  }

  it("saves the cleaned answers", async () => {
    const { eventId } = await makeEvent({ questions });
    const [a] = await makeUsers(1);
    const result = await createRsvp(eventId, a, { gh: " octocat ", coc: "on" });
    if ("error" in result) throw new Error(result.error);
    expect(await answersOf(result.id)).toEqual({ gh: "octocat", coc: true });
  });

  it("rejects missing required answers and saves nothing", async () => {
    const { eventId } = await makeEvent({ questions });
    const [a] = await makeUsers(1);
    expect(await createRsvp(eventId, a)).toEqual({
      error: "invalid_answers",
      fieldErrors: { gh: "This question is required." },
    });
    expect(await statuses(eventId)).toEqual({});
  });

  it("stores {} when the event has no questions", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    const result = await createRsvp(eventId, a, { stray: "x" });
    if ("error" in result) throw new Error(result.error);
    expect(await answersOf(result.id)).toEqual({});
  });
});

// One seat, taken; two people waiting; the organizer runs the event.
async function fullEvent() {
  const { eventId, orgId } = await makeEvent({ capacity: 1 });
  const [organizer, going, first, second] = await makeUsers(4);
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [orgId, organizer],
  );
  const ids: number[] = [];
  for (const user of [going, first, second]) {
    const made = await createRsvp(eventId, user);
    if ("error" in made) throw new Error(made.error);
    ids.push(made.id);
  }
  return { eventId, organizer, going, first, second, ids };
}

describe("letIn", () => {
  async function capacityOf(eventId: number) {
    const { rows } = await getPool().query(
      "SELECT capacity FROM events WHERE id = $1",
      [eventId],
    );
    return rows[0].capacity;
  }

  async function promotions() {
    const { rows } = await getPool().query(
      `SELECT channel, payload->>'rsvpId' AS id FROM outbox
       WHERE kind = 'waitlist_promoted' ORDER BY channel`,
    );
    return rows.map((row) => [row.channel, Number(row.id)]);
  }

  it("adds a spot for that person only, whatever their place in line", async () => {
    const { eventId, organizer, going, first, second, ids } = await fullEvent();
    expect(await letIn(organizer, eventId, ids[2])).toBe(true);
    expect(await statusOf(eventId, second)).toBe("confirmed");
    expect(await statusOf(eventId, going)).toBe("confirmed");
    expect(await statusOf(eventId, first)).toBe("waitlisted");
    expect(await capacityOf(eventId)).toBe(2);
    expect(await promotions()).toEqual([["slack", ids[2]]]);
  });

  it("adds one spot when two organizers press it at once", async () => {
    const { eventId, organizer, ids } = await fullEvent();
    const results = await Promise.all([
      letIn(organizer, eventId, ids[1]),
      letIn(organizer, eventId, ids[1]),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(await capacityOf(eventId)).toBe(2);
    expect(await promotions()).toHaveLength(1);
  });

  it("changes nothing for outsiders, wrong ids or a cancelled event", async () => {
    const { eventId, organizer, first, ids } = await fullEvent();
    expect(await letIn(first, eventId, ids[1])).toBe(false);
    expect(await letIn(organizer, eventId + 1, ids[1])).toBe(false);
    expect(await letIn(organizer, eventId, 999)).toBe(false);
    expect(await letIn(organizer, eventId, ids[0])).toBe(false);
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect(await letIn(organizer, eventId, ids[1])).toBe(false);
    expect(await statusOf(eventId, first)).toBe("waitlisted");
    expect(await capacityOf(eventId)).toBe(1);
    expect(await promotions()).toEqual([]);
  });

  it("won't let in someone from another event the organizer doesn't run", async () => {
    const { eventId, organizer, first, ids } = await fullEvent();
    const { rows } = await getPool().query(
      `WITH org AS (INSERT INTO orgs (name, slug) VALUES ('Mine', 'mine') RETURNING id),
            member AS (INSERT INTO org_members (org_id, user_id, role)
                       SELECT id, $1, 'owner' FROM org)
       INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity)
       SELECT now(), id, 'mine', 'Mine', now() + interval '7 days', 'irl', 1 FROM org
       RETURNING id`,
      [organizer],
    );
    await getPool().query("DELETE FROM org_members WHERE org_id = 1");
    expect(await letIn(organizer, Number(rows[0].id), ids[1])).toBe(false);
    expect(await statusOf(eventId, first)).toBe("waitlisted");
  });
});

describe("removeGuest", () => {
  it("cancels the RSVP and gives the seat to the next in line", async () => {
    const { eventId, organizer, going, first, second, ids } = await fullEvent();
    expect(await removeGuest(organizer, eventId, ids[0])).toBe(true);
    expect(await statusOf(eventId, going)).toBeUndefined();
    expect(await statusOf(eventId, first)).toBe("confirmed");
    expect(await statusOf(eventId, second)).toBe("waitlisted");
    expect(await statuses(eventId)).toMatchObject({ cancelled: 1 });
  });

  it("takes someone off the waitlist without moving anyone else", async () => {
    const { eventId, organizer, going, first, second, ids } = await fullEvent();
    expect(await removeGuest(organizer, eventId, ids[1])).toBe(true);
    expect(await statusOf(eventId, first)).toBeUndefined();
    expect(await statusOf(eventId, going)).toBe("confirmed");
    expect(await statusOf(eventId, second)).toBe("waitlisted");
  });

  it("changes nothing for outsiders, wrong ids or a cancelled event", async () => {
    const { eventId, organizer, first, ids } = await fullEvent();
    const before = await statuses(eventId);
    expect(await removeGuest(first, eventId, ids[0])).toBe(false);
    expect(await removeGuest(organizer, eventId + 1, ids[0])).toBe(false);
    expect(await removeGuest(organizer, eventId, 999)).toBe(false);
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect(await removeGuest(organizer, eventId, ids[0])).toBe(false);
    expect(await statuses(eventId)).toEqual(before);
  });

  it("queues one DM telling them, and none when they leave themselves", async () => {
    const { eventId, organizer, first, ids } = await fullEvent();
    await removeGuest(organizer, eventId, ids[2]);
    await removeGuest(organizer, eventId, ids[2]);
    await cancelRsvp(eventId, first);
    const { rows } = await getPool().query(
      `SELECT channel, payload FROM outbox
       WHERE kind = 'rsvp_removed' ORDER BY channel`,
    );
    expect(rows).toEqual([{ channel: "slack", payload: { rsvpId: ids[2] } }]);
  });

  it("leaves a newer RSVP alone when the page showed the old one", async () => {
    const { eventId, organizer, second, ids } = await fullEvent();
    await cancelRsvp(eventId, second);
    await createRsvp(eventId, second);
    expect(await removeGuest(organizer, eventId, ids[2])).toBe(false);
    expect(await statusOf(eventId, second)).toBe("waitlisted");
  });
});

describe("deleteRsvp", () => {
  it("removes the row for good and promotes the waitlist", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b] = await makeUsers(2);
    const first = await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    if (!("id" in first)) throw new Error("rsvp setup failed");
    expect(await deleteRsvp(await makeAdmin(), eventId, first.id)).toBe(true);
    const { rows } = await getPool().query(
      "SELECT user_id FROM rsvps WHERE event_id = $1",
      [eventId],
    );
    expect(rows.map((r) => Number(r.user_id))).toEqual([b]);
    expect(await statusOf(eventId, b)).toBe("confirmed");
  });

  it("returns false for an RSVP of another event", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    const rsvp = await createRsvp(eventId, a);
    if (!("id" in rsvp)) throw new Error("rsvp setup failed");
    const admin = await makeAdmin();
    expect(await deleteRsvp(admin, eventId + 1, rsvp.id)).toBe(false);
    expect(await statusOf(eventId, a)).toBe("confirmed");
  });

  it("refuses anyone who isn't a site admin, or is a banned one", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    const admin = await makeAdmin();
    const rsvp = await createRsvp(eventId, a);
    if (!("id" in rsvp)) throw new Error("rsvp setup failed");
    expect(await deleteRsvp(a, eventId, rsvp.id)).toBe(false);
    const verified = (value: boolean) =>
      getPool().query("UPDATE users SET email_verified = $1 WHERE id = $2", [
        value,
        admin,
      ]);
    await verified(false);
    expect(await deleteRsvp(admin, eventId, rsvp.id)).toBe(false);
    await verified(true);
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      admin,
    ]);
    expect(await deleteRsvp(admin, eventId, rsvp.id)).toBe(false);
    expect(await statusOf(eventId, a)).toBe("confirmed");
  });
});

describe("cancelRsvpById", () => {
  it("only cancels for a live key that can write to that event", async () => {
    const { eventId, orgId } = await makeEvent();
    const [guest, organizer, stranger] = await makeUsers(3);
    await getPool().query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [orgId, organizer],
    );
    const rsvp = await createRsvp(eventId, guest);
    if (!("id" in rsvp)) throw new Error("rsvp setup failed");
    let made = 0;
    const key = async (columns: {
      user?: number;
      event?: number;
      readOnly?: boolean;
      revoked?: boolean;
    }) => {
      const { rows } = await getPool().query(
        `INSERT INTO api_keys (user_id, event_id, name, key_hash, prefix, read_only, revoked_at)
         VALUES ($1, $2, 'k', $3, 'rsvp_', $4, CASE WHEN $5 THEN now() END)
         RETURNING id`,
        [
          columns.user ?? null,
          columns.event ?? null,
          `hash${made++}`,
          columns.readOnly ?? false,
          columns.revoked ?? false,
        ],
      );
      return Number(rows[0].id);
    };

    for (const bad of [
      await key({ user: stranger }),
      await key({ user: organizer, readOnly: true }),
      await key({ user: organizer, revoked: true }),
      await key({ event: eventId, revoked: true }),
    ]) {
      expect(await cancelRsvpById(bad, eventId, rsvp.id)).toBe(false);
    }
    expect(await statusOf(eventId, guest)).toBe("confirmed");

    const own = await key({ user: organizer });
    expect(await cancelRsvpById(own, eventId, rsvp.id)).toBe(true);
    const again = await createRsvp(eventId, guest);
    if (!("id" in again)) throw new Error("rsvp setup failed");
    const events = await key({ event: eventId });
    expect(await cancelRsvpById(events, eventId, again.id)).toBe(true);
  });
});

describe("cancelRsvp", () => {
  it("promotes the oldest waitlisted user into the freed seat", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b, c] = await makeUsers(3);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    await createRsvp(eventId, c);
    expect(await cancelRsvp(eventId, a)).toEqual({ promoted: [b] });
    expect(await statusOf(eventId, a)).toBeUndefined();
    expect(await statusOf(eventId, b)).toBe("confirmed");
    expect(await statusOf(eventId, c)).toBe("waitlisted");
  });

  it("keeps the cancelled row as history", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    await cancelRsvp(eventId, a);
    const { rows } = await getPool().query(
      "SELECT status FROM rsvps WHERE event_id = $1",
      [eventId],
    );
    expect(rows).toEqual([{ status: "cancelled" }]);
  });

  it("promotes nobody when a waitlisted RSVP is cancelled", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b] = await makeUsers(2);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    expect(await cancelRsvp(eventId, b)).toEqual({ promoted: [] });
    expect(await statusOf(eventId, a)).toBe("confirmed");
  });

  it("promotes nobody when there is no waitlist", async () => {
    const { eventId } = await makeEvent({ capacity: 2 });
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    expect(await cancelRsvp(eventId, a)).toEqual({ promoted: [] });
  });

  it("is a no-op when the user has no live RSVP", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b] = await makeUsers(2);
    await createRsvp(eventId, a);
    expect(await cancelRsvp(eventId, b)).toEqual({ promoted: [] });
    expect(await statusOf(eventId, a)).toBe("confirmed");
  });

  it("fills several freed seats at once when capacity was raised", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b, c, d] = await makeUsers(4);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    await createRsvp(eventId, c);
    await createRsvp(eventId, d);
    await getPool().query("UPDATE events SET capacity = 2 WHERE id = $1", [
      eventId,
    ]);
    expect(await cancelRsvp(eventId, a)).toEqual({ promoted: [b, c] });
    expect(await statusOf(eventId, d)).toBe("waitlisted");
  });

  it("puts someone who cancels and RSVPs again at the back of the waitlist", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b, c] = await makeUsers(3);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    await cancelRsvp(eventId, b);
    await createRsvp(eventId, c);
    expect(await createRsvp(eventId, b)).toMatchObject({
      status: "waitlisted",
    });
    expect(await cancelRsvp(eventId, a)).toEqual({ promoted: [c] });
  });

  it("does not promote past capacity when cancels race", async () => {
    const { eventId } = await makeEvent({ capacity: 3 });
    const users = await makeUsers(8);
    for (const user of users) await createRsvp(eventId, user);
    await Promise.all(
      users.slice(0, 3).map((user) => cancelRsvp(eventId, user)),
    );
    expect(await statuses(eventId)).toMatchObject({
      confirmed: 3,
      waitlisted: 2,
      cancelled: 3,
    });
  });
});

async function linkSlack(userIds: number[]): Promise<void> {
  await getPool().query(
    "UPDATE users SET slack_id = 'U' || lpad(id::text, 8, '0') WHERE id = ANY($1::bigint[])",
    [userIds],
  );
}

async function outbox(): Promise<{ kind: string; rsvpId: number }[]> {
  const { rows } = await getPool().query(
    "SELECT kind, payload FROM outbox ORDER BY id",
  );
  return rows.map((r) => ({ kind: r.kind, rsvpId: r.payload.rsvpId }));
}

describe("rsvp notifications", () => {
  it("queues a confirmation or waitlist DM for each new RSVP", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b] = await makeUsers(2);
    const first = await createRsvp(eventId, a);
    const second = await createRsvp(eventId, b);
    expect(await outbox()).toEqual([
      { kind: "rsvp_confirmed", rsvpId: "id" in first && first.id },
      { kind: "rsvp_waitlisted", rsvpId: "id" in second && second.id },
    ]);
  });

  it("does not queue again when the same user RSVPs twice", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    await createRsvp(eventId, a);
    expect(await outbox()).toHaveLength(1);
  });

  it("queues nothing when the RSVP is rejected", async () => {
    const { eventId } = await makeEvent({ cancelled: true });
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    expect(await outbox()).toHaveLength(0);
  });

  it("queues a promotion DM for the promoted RSVP", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b] = await makeUsers(2);
    await createRsvp(eventId, a);
    const waiting = await createRsvp(eventId, b);
    await cancelRsvp(eventId, a);
    expect((await outbox()).at(-1)).toEqual({
      kind: "waitlist_promoted",
      rsvpId: "id" in waiting && waiting.id,
    });
  });

  it("queues a Slack DM and channel invite when confirmed, DM only when waitlisted", async () => {
    const { eventId } = await makeEvent({ capacity: 1, channel: "C0EVENT01" });
    const [a, b] = await makeUsers(2);
    await linkSlack([a, b]);
    const first = await createRsvp(eventId, a);
    const second = await createRsvp(eventId, b);
    const firstId = "id" in first && first.id;
    const secondId = "id" in second && second.id;
    expect(await outbox()).toEqual([
      { kind: "rsvp_confirmed", rsvpId: firstId },
      { kind: "channel_invite", rsvpId: firstId },
      { kind: "rsvp_waitlisted", rsvpId: secondId },
    ]);

    await cancelRsvp(eventId, a);
    expect((await outbox()).slice(-2)).toEqual([
      { kind: "waitlist_promoted", rsvpId: secondId },
      { kind: "channel_invite", rsvpId: secondId },
    ]);
  });

  it("queues no channel invite when the event has no channel or the user has no Slack", async () => {
    const { eventId } = await makeEvent({ channel: null });
    const [a, b] = await makeUsers(2);
    await linkSlack([a]);
    await createRsvp(eventId, a);

    await getPool().query(
      "UPDATE events SET slack_channel_id = 'C0EVENT01' WHERE id = $1",
      [eventId],
    );
    await createRsvp(eventId, b);
    expect((await outbox()).map((r) => r.kind)).toEqual([
      "rsvp_confirmed",
      "rsvp_confirmed",
    ]);
  });

  it("does not queue Slack notices again when the same user RSVPs twice", async () => {
    const { eventId } = await makeEvent({ channel: "C0EVENT01" });
    const [a] = await makeUsers(1);
    await linkSlack([a]);
    await createRsvp(eventId, a);
    await createRsvp(eventId, a);
    expect(await outbox()).toHaveLength(2);
  });
});

describe("getRsvpSummary", () => {
  it("counts confirmed and waitlisted, ignoring cancelled", async () => {
    const { eventId } = await makeEvent({ capacity: 2 });
    const [a, b, c, d] = await makeUsers(4);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    await createRsvp(eventId, c);
    await createRsvp(eventId, d);
    await cancelRsvp(eventId, d);
    expect(await getRsvpSummary(eventId, null)).toEqual({
      confirmedCount: 2,
      waitlistedCount: 1,
      myStatus: null,
      muted: false,
      myAnswers: null,
    });
  });

  it("returns zeros for an event with no RSVPs", async () => {
    const { eventId } = await makeEvent();
    expect(await getRsvpSummary(eventId, null)).toEqual({
      confirmedCount: 0,
      waitlistedCount: 0,
      myStatus: null,
      muted: false,
      myAnswers: null,
    });
  });

  it("gives a person their own answers, only while they hold an RSVP", async () => {
    const { eventId } = await makeEvent({
      questions: [{ id: "gh", label: "GitHub", type: "text", required: true }],
    });
    const [ada, bob, cat] = await makeUsers(3);
    await createRsvp(eventId, ada, { gh: "ada" });
    await createRsvp(eventId, bob, { gh: "bob" });
    expect((await getRsvpSummary(eventId, ada)).myAnswers).toEqual({
      gh: "ada",
    });
    expect((await getRsvpSummary(eventId, cat)).myAnswers).toBeNull();
    await cancelRsvp(eventId, ada);
    expect((await getRsvpSummary(eventId, ada)).myAnswers).toBeNull();
  });

  it("reports the signed-in user's own status", async () => {
    const { eventId } = await makeEvent({ capacity: 1 });
    const [a, b, c] = await makeUsers(3);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);
    expect((await getRsvpSummary(eventId, a)).myStatus).toBe("confirmed");
    expect((await getRsvpSummary(eventId, b)).myStatus).toBe("waitlisted");
    expect((await getRsvpSummary(eventId, c)).myStatus).toBeNull();
  });

  it("does not report a cancelled RSVP as the user's status", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    await cancelRsvp(eventId, a);
    expect((await getRsvpSummary(eventId, a)).myStatus).toBeNull();
  });

  it("returns numbers, not strings", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    const summary = await getRsvpSummary(eventId, a);
    expect(typeof summary.confirmedCount).toBe("number");
    expect(typeof summary.waitlistedCount).toBe("number");
  });
});

describe("setNotifications", () => {
  it("mutes and unmutes the user's own RSVP", async () => {
    const { eventId } = await makeEvent();
    const [a, b] = await makeUsers(2);
    await createRsvp(eventId, a);
    await createRsvp(eventId, b);

    expect(await setNotifications(eventId, a, false)).toBe(true);
    expect((await getRsvpSummary(eventId, a)).muted).toBe(true);
    expect((await getRsvpSummary(eventId, b)).muted).toBe(false);

    expect(await setNotifications(eventId, a, true)).toBe(true);
    expect((await getRsvpSummary(eventId, a)).muted).toBe(false);
  });

  it("does nothing without an active RSVP", async () => {
    const { eventId } = await makeEvent();
    const [a, b] = await makeUsers(2);
    await createRsvp(eventId, a);
    await cancelRsvp(eventId, a);
    expect(await setNotifications(eventId, a, false)).toBe(false);
    expect(await setNotifications(eventId, b, false)).toBe(false);
  });

  it("starts a fresh RSVP unmuted after a muted one was cancelled", async () => {
    const { eventId } = await makeEvent();
    const [a] = await makeUsers(1);
    await createRsvp(eventId, a);
    await setNotifications(eventId, a, false);
    await cancelRsvp(eventId, a);
    await createRsvp(eventId, a);
    expect((await getRsvpSummary(eventId, a)).muted).toBe(false);
  });
});

describe("createRsvp on a sub-RSVP", () => {
  // A published sub-RSVP under makeEvent()'s event.
  async function setup(opts: {
    requireParent: boolean;
    parentCapacity?: number;
  }) {
    const { eventId: parentId, orgId } = await makeEvent({
      capacity: opts.parentCapacity,
    });
    await getPool().query(
      "UPDATE events SET subs_require_parent = $2 WHERE id = $1",
      [parentId, opts.requireParent],
    );
    const sub = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       VALUES (now(), $1, $2, 'kickoff', 'Kickoff', now() + interval '7 days', 'ysws')
       RETURNING id`,
      [orgId, parentId],
    );
    return { parentId, subId: Number(sub.rows[0].id) };
  }

  it("needs no parent RSVP when the program doesn't ask for one", async () => {
    const { parentId, subId } = await setup({ requireParent: false });
    const [ada] = await makeUsers(1);
    expect(await createRsvp(subId, ada)).toMatchObject({ status: "confirmed" });
    expect(await statuses(parentId)).toEqual({});
  });

  it("refuses someone who hasn't RSVPed to the parent, then lets them in", async () => {
    const { parentId, subId } = await setup({ requireParent: true });
    const [ada] = await makeUsers(1);
    expect(await createRsvp(subId, ada)).toEqual({ error: "parent_required" });
    expect(await statuses(subId)).toEqual({});

    await createRsvp(parentId, ada);
    expect(await createRsvp(subId, ada)).toMatchObject({ status: "confirmed" });
  });

  it("doesn't count being waitlisted on the parent", async () => {
    const { parentId, subId } = await setup({
      requireParent: true,
      parentCapacity: 1,
    });
    const [ada, bob] = await makeUsers(2);
    await createRsvp(parentId, ada);
    expect(await createRsvp(parentId, bob)).toMatchObject({
      status: "waitlisted",
    });
    expect(await createRsvp(subId, bob)).toEqual({ error: "parent_required" });
  });

  it("doesn't count a parent RSVP that was cancelled", async () => {
    const { parentId, subId } = await setup({ requireParent: true });
    const [ada] = await makeUsers(1);
    await createRsvp(parentId, ada);
    await cancelRsvp(parentId, ada);
    expect(await createRsvp(subId, ada)).toEqual({ error: "parent_required" });
  });

  it("takes nobody while its program is a draft", async () => {
    const { parentId, subId } = await setup({ requireParent: false });
    await getPool().query(
      "UPDATE events SET published_at = NULL WHERE id = $1",
      [parentId],
    );
    const [ada] = await makeUsers(1);
    expect(await createRsvp(subId, ada)).toEqual({ error: "closed" });
    expect(await statuses(subId)).toEqual({});
  });

  it("is a rule of the parent, not of the sub-RSVP", async () => {
    // The flag on a sub-RSVP itself means nothing: it has no sub-RSVPs.
    const { subId } = await setup({ requireParent: false });
    await getPool().query(
      "UPDATE events SET subs_require_parent = true WHERE id = $1",
      [subId],
    );
    const [ada] = await makeUsers(1);
    expect(await createRsvp(subId, ada)).toMatchObject({ status: "confirmed" });
  });
});

describe("leaving a parent that sub-RSVPs require", () => {
  // Parent with two published sub-RSVPs; "workshop" has one seat.
  async function setup(requireParent: boolean) {
    const { eventId: parentId, orgId } = await makeEvent();
    await getPool().query(
      "UPDATE events SET subs_require_parent = $2 WHERE id = $1",
      [parentId, requireParent],
    );
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind, capacity)
       VALUES (now(), $1, $2, 'kickoff', 'Kickoff', now() + interval '7 days', 'ysws', NULL),
              (now(), $1, $2, 'workshop', 'Workshop', now() + interval '8 days', 'ysws', 1)
       RETURNING id`,
      [orgId, parentId],
    );
    const [ada, bob] = await makeUsers(2);
    for (const user of [ada, bob]) await createRsvp(parentId, user);
    const [kickoff, workshop] = rows.map((r) => Number(r.id));
    await createRsvp(kickoff, ada);
    await createRsvp(workshop, ada);
    await createRsvp(workshop, bob);
    return { parentId, kickoff, workshop, ada, bob };
  }

  it("cancels that person's sub-RSVPs and frees their seats", async () => {
    const { parentId, kickoff, workshop, ada, bob } = await setup(true);
    expect(await statusOf(workshop, bob)).toBe("waitlisted");

    await cancelRsvp(parentId, ada);
    expect(await statusOf(kickoff, ada)).toBeUndefined();
    expect(await statusOf(workshop, ada)).toBeUndefined();
    // Bob is still in the program, and takes the seat Ada left.
    expect(await statusOf(parentId, bob)).toBe("confirmed");
    expect(await statusOf(workshop, bob)).toBe("confirmed");
    // Kept as history, like any cancelled RSVP.
    expect(await statuses(kickoff)).toEqual({ cancelled: 1 });
  });

  it("leaves sub-RSVPs alone when the program doesn't require the parent", async () => {
    const { parentId, kickoff, workshop, ada } = await setup(false);
    await cancelRsvp(parentId, ada);
    expect(await statusOf(kickoff, ada)).toBe("confirmed");
    expect(await statusOf(workshop, ada)).toBe("confirmed");
  });

  it("does nothing to the parent when someone leaves only a sub-RSVP", async () => {
    const { parentId, kickoff, workshop, ada } = await setup(true);
    await cancelRsvp(kickoff, ada);
    expect(await statusOf(parentId, ada)).toBe("confirmed");
    expect(await statusOf(workshop, ada)).toBe("confirmed");
  });

  it("also applies when an admin deletes the parent RSVP for good", async () => {
    const { parentId, kickoff, workshop, ada, bob } = await setup(true);
    const { rows } = await getPool().query(
      "SELECT id FROM rsvps WHERE event_id = $1 AND user_id = $2",
      [parentId, ada],
    );
    expect(
      await deleteRsvp(await makeAdmin(), parentId, Number(rows[0].id)),
    ).toBe(true);
    expect(await statusOf(kickoff, ada)).toBeUndefined();
    expect(await statusOf(workshop, bob)).toBe("confirmed");
  });
});

describe("getMyStatuses", () => {
  it("maps each event the person is in to their status, and nothing else", async () => {
    const { eventId: full, orgId } = await makeEvent({ capacity: 1 });
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
       VALUES (now(), $1, 'second', 'Second', now() + interval '7 days', 'ysws'),
              (now(), $1, 'third', 'Third', now() + interval '7 days', 'ysws'),
              (now(), $1, 'fourth', 'Fourth', now() + interval '7 days', 'ysws')
       RETURNING id`,
      [orgId],
    );
    const [second, third, fourth] = rows.map((r) => Number(r.id));
    const [ada, bob] = await makeUsers(2);
    await createRsvp(full, bob);
    await createRsvp(full, ada);
    await createRsvp(second, ada);
    await createRsvp(third, ada);
    await cancelRsvp(third, ada);
    await createRsvp(fourth, bob);

    const mine = await getMyStatuses([full, second, third, fourth], ada);
    expect([...mine]).toEqual(
      expect.arrayContaining([
        [full, "waitlisted"],
        [second, "confirmed"],
      ]),
    );
    expect(mine.size).toBe(2);
    // Only the events asked about.
    expect((await getMyStatuses([second], ada)).size).toBe(1);
    expect((await getMyStatuses([], ada)).size).toBe(0);
  });
});

describe("listMyRsvps", () => {
  it("lists the person's live RSVPs, soonest first", async () => {
    const { eventId: full, orgId } = await makeEvent({ capacity: 1 });
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, parent_id)
       VALUES (now(), $1, 'sooner', 'Sooner', now() + interval '2 days', 'ysws', $2),
              (now(), $1, 'left', 'Left', now() + interval '3 days', 'ysws', NULL),
              (now(), $1, 'theirs', 'Theirs', now() + interval '4 days', 'ysws', NULL)
       RETURNING id`,
      [orgId, full],
    );
    const [sooner, left, theirs] = rows.map((r) => Number(r.id));
    const [ada, bob] = await makeUsers(2);
    await createRsvp(full, bob);
    await createRsvp(full, ada);
    await createRsvp(sooner, ada);
    await createRsvp(left, ada);
    await cancelRsvp(left, ada);
    await createRsvp(theirs, bob);

    const mine = await listMyRsvps(ada);
    expect(mine.map((r) => [r.slug, r.status, r.parentSlug])).toEqual([
      ["sooner", "confirmed", "my-event"],
      ["my-event", "waitlisted", null],
    ]);
    expect(mine[0]).toMatchObject({
      title: "Sooner",
      kind: "ysws",
      parentId: full,
      cancelled: false,
    });
    expect(mine[0].startsAt).toBeInstanceOf(Date);
  });
});

describe("updateAnswers", () => {
  const questions = [
    { id: "gh", label: "GitHub", type: "text", required: true },
    { id: "diet", label: "Diet", type: "text", required: false },
  ];

  async function rowOf(eventId: number, userId: number) {
    const { rows } = await getPool().query(
      `SELECT answers, status, created_at, status_changed_at FROM rsvps
       WHERE event_id = $1 AND user_id = $2`,
      [eventId, userId],
    );
    return rows[0];
  }

  it("replaces the answers and keeps a waitlisted person's place", async () => {
    const { eventId } = await makeEvent({ capacity: 1, questions });
    const [ada, bob] = await makeUsers(2);
    await createRsvp(eventId, ada, { gh: "ada" });
    await createRsvp(eventId, bob, { gh: "bob", diet: "vegan" });
    const adaBefore = await rowOf(eventId, ada);
    const before = await rowOf(eventId, bob);
    expect(before.status).toBe("waitlisted");

    // diet is left empty, so its old answer goes away.
    expect(await updateAnswers(eventId, bob, { gh: " bobby " })).toEqual({
      ok: true,
    });
    expect(await rowOf(eventId, bob)).toEqual({
      ...before,
      answers: { gh: "bobby" },
    });
    expect(await rowOf(eventId, ada)).toEqual(adaBefore);
  });

  it("rejects bad answers and changes nothing", async () => {
    const { eventId } = await makeEvent({ questions });
    const [ada] = await makeUsers(1);
    await createRsvp(eventId, ada, { gh: "ada" });
    expect(await updateAnswers(eventId, ada, { diet: "vegan" })).toEqual({
      error: "invalid_answers",
      fieldErrors: { gh: "This question is required." },
    });
    expect((await rowOf(eventId, ada)).answers).toEqual({ gh: "ada" });
  });

  it("keeps answers to questions the organizer has since removed", async () => {
    const { eventId } = await makeEvent({ questions });
    const [ada] = await makeUsers(1);
    await createRsvp(eventId, ada, { gh: "ada", diet: "vegan" });
    await getPool().query("UPDATE events SET questions = $1 WHERE id = $2", [
      JSON.stringify([questions[0]]),
      eventId,
    ]);
    await updateAnswers(eventId, ada, { gh: "lovelace" });
    expect((await rowOf(eventId, ada)).answers).toEqual({
      gh: "lovelace",
      diet: "vegan",
    });
  });

  it("needs a live RSVP", async () => {
    const { eventId } = await makeEvent({ questions });
    const [ada, bob] = await makeUsers(2);
    await createRsvp(eventId, ada, { gh: "ada" });
    await cancelRsvp(eventId, ada);
    for (const user of [ada, bob]) {
      expect(await updateAnswers(eventId, user, { gh: "new" })).toEqual({
        error: "not_going",
      });
    }
    expect((await rowOf(eventId, ada)).answers).toEqual({ gh: "ada" });
  });

  it("stops once RSVPs close or the event is cancelled", async () => {
    const { eventId } = await makeEvent({ questions });
    const [ada] = await makeUsers(1);
    await createRsvp(eventId, ada, { gh: "ada" });
    const set = (column: "rsvps_close_at" | "cancelled_at") =>
      getPool().query(
        `UPDATE events SET ${column} = now() - interval '1 hour' WHERE id = $1`,
        [eventId],
      );
    await set("rsvps_close_at");
    expect(await updateAnswers(eventId, ada, { gh: "new" })).toEqual({
      error: "closed",
    });
    await set("cancelled_at");
    expect(await updateAnswers(eventId, ada, { gh: "new" })).toEqual({
      error: "cancelled",
    });
    expect((await rowOf(eventId, ada)).answers).toEqual({ gh: "ada" });
  });
});

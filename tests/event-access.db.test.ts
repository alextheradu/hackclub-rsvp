import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { expireAndWarn } from "@/jobs/expire-domains";
import { createApiKey, listApiKeys, revokeApiKey } from "@/lib/api-keys";
import { closePool, getPool } from "@/lib/db";
import {
  canManageEvent,
  cancelEvent,
  createEvent,
  listEventsForUser,
  publishEvent,
  queueBroadcast,
  updateEvent,
  updateEventQuestions,
  updateEventTheme,
} from "@/lib/events";
import { inviteOrganizers } from "@/lib/organizer-invite";
import {
  getRecentRsvps,
  getRoster,
  getRosterCounts,
  getRsvpDays,
} from "@/lib/roster";
import { createRsvp } from "@/lib/rsvps";
import { DEFAULT_THEME } from "@/lib/theme";
import {
  createWebhook,
  listWebhooks,
  revokeWebhook,
  sendTestWebhook,
} from "@/lib/webhooks";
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

type World = {
  owner: number;
  co: number;
  prog: number;
  solo: number;
  other: number;
  program: number;
  sub: number;
};

// co was added to solo only; prog was added to program, so it also runs sub.
async function seed(): Promise<World> {
  const pool = getPool();
  const users = await pool.query(
    `INSERT INTO users (hca_id, email) VALUES
       ('ident!owner', 'owner@example.com'),
       ('ident!co', 'co@example.com'),
       ('ident!prog', 'prog@example.com'),
       ('ident!guest', 'guest@example.com')
     RETURNING id`,
  );
  const [owner, co, prog, guest] = users.rows.map((r) => Number(r.id));
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const orgId = Number(org.rows[0].id);
  await pool.query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [orgId, owner],
  );
  const event = async (slug: string, parentId: number | null = null) => {
    const { rows } = await pool.query(
      `INSERT INTO events (org_id, slug, title, kind, parent_id)
       VALUES ($1, $2, 'Event', 'ysws', $3) RETURNING id`,
      [orgId, slug, parentId],
    );
    const id = Number(rows[0].id);
    await pool.query(
      "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, 'confirmed')",
      [id, guest],
    );
    return id;
  };
  const solo = await event("solo-event");
  const other = await event("other-event");
  const program = await event("program");
  const sub = await event("kickoff", program);
  await pool.query(
    "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2), ($3, $4)",
    [solo, co, program, prog],
  );
  return { owner, co, prog, solo, other, program, sub };
}

const changes = {
  title: "Renamed",
  description: null,
  startsAt: null,
  endsAt: null,
  timezone: "UTC",
  capacity: null,
  website: null,
  onlineUrl: null,
  locationDisplay: null,
  slackChannelId: null,
};

async function ownerKey(w: World, eventId: number) {
  const made = await createApiKey(w.owner, eventId, "owner's key");
  if (!made.ok) throw new Error("setup failed");
  return made.id;
}

async function ownerHook(w: World, eventId: number) {
  const made = await createWebhook(
    w.owner,
    eventId,
    "https://example.com/hook",
  );
  if (!made.ok) throw new Error("setup failed");
  return made.id;
}

// Each check answers "was this person let in?" for one manage action.
const checks: [
  string,
  (w: World, userId: number, eventId: number) => Promise<boolean>,
][] = [
  ["canManageEvent", (_w, u, e) => canManageEvent(u, e)],
  ["getRoster", async (_w, u, e) => (await getRoster(u, e)) !== null],
  [
    "getRosterCounts",
    async (_w, u, e) => (await getRosterCounts(u, e)) !== null,
  ],
  [
    "getRecentRsvps",
    async (_w, u, e) => (await getRecentRsvps(u, e)).length > 0,
  ],
  ["getRsvpDays", async (_w, u, e) => (await getRsvpDays(u, e)).length > 0],
  ["listApiKeys", async (_w, u, e) => (await listApiKeys(u, e)) !== null],
  ["createApiKey", async (_w, u, e) => (await createApiKey(u, e, "k")).ok],
  ["revokeApiKey", async (w, u, e) => revokeApiKey(u, e, await ownerKey(w, e))],
  ["listWebhooks", async (_w, u, e) => (await listWebhooks(u, e)) !== null],
  [
    "createWebhook",
    async (_w, u, e) =>
      (await createWebhook(u, e, "https://example.com/mine")).ok,
  ],
  [
    "revokeWebhook",
    async (w, u, e) => revokeWebhook(u, e, await ownerHook(w, e)),
  ],
  [
    "sendTestWebhook",
    async (w, u, e) => sendTestWebhook(u, e, await ownerHook(w, e)),
  ],
  [
    "updateEventTheme",
    async (_w, u, e) => (await updateEventTheme(u, e, DEFAULT_THEME)) === "ok",
  ],
  [
    "updateEventQuestions",
    async (_w, u, e) => (await updateEventQuestions(u, e, [])) === "ok",
  ],
  [
    "queueBroadcast",
    async (_w, u, e) => (await queueBroadcast(u, e, "Hello!")).ok,
  ],
  ["updateEvent", async (_w, u, e) => (await updateEvent(u, e, changes)).ok],
  ["publishEvent", async (_w, u, e) => (await publishEvent(u, e)) === "ok"],
  ["cancelEvent", async (_w, u, e) => (await cancelEvent(u, e)) === "ok"],
];

describe.each(checks)("%s", (_name, allowed) => {
  it("lets a co-organizer manage the event they were added to", async () => {
    const w = await seed();
    expect(await allowed(w, w.co, w.solo)).toBe(true);
  });

  it("keeps a co-organizer out of the org's other events", async () => {
    const w = await seed();
    expect(await allowed(w, w.co, w.other)).toBe(false);
  });

  it("lets a program's co-organizer manage its sub-RSVPs", async () => {
    const w = await seed();
    expect(await allowed(w, w.prog, w.sub)).toBe(true);
  });
});

describe("someone who can manage an event two ways", () => {
  it("sees each RSVP once", async () => {
    const w = await seed();
    const pool = getPool();
    // A site admin who joined the org from the admin panel and was also added.
    await pool.query(
      `INSERT INTO org_members (org_id, user_id, role)
       SELECT org_id, $1, 'admin' FROM events WHERE id = $2`,
      [w.co, w.solo],
    );
    expect(await getRecentRsvps(w.co, w.solo)).toHaveLength(1);
    expect(await getRsvpDays(w.co, w.solo)).toEqual([
      expect.objectContaining({ count: 1 }),
    ]);
  });
});

describe("listEventsForUser", () => {
  it("lists the events someone was added to, not the org's others", async () => {
    const w = await seed();
    const events = await listEventsForUser(w.co);
    expect(events.map((e) => e.id)).toEqual([w.solo]);
  });

  it("lists an event once for an org member who was also added", async () => {
    const w = await seed();
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2)",
      [w.solo, w.owner],
    );
    const ids = (await listEventsForUser(w.owner)).map((e) => e.id);
    expect(ids.filter((id) => id === w.solo)).toHaveLength(1);
  });

  it("lists a program and its sub-RSVPs for the program's co-organizer", async () => {
    const w = await seed();
    const events = await listEventsForUser(w.prog);
    expect(events.map((e) => e.id).sort()).toEqual([w.program, w.sub].sort());
  });

  it("names the program of a sub-RSVP added on its own", async () => {
    const w = await seed();
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2)",
      [w.sub, w.co],
    );
    const sub = (await listEventsForUser(w.co)).find((e) => e.id === w.sub);
    expect(sub).toMatchObject({
      parentId: w.program,
      parentSlug: "program",
      parentTitle: "Event",
    });
  });

  it("still leaves out events a site admin only joined to look after", async () => {
    const w = await seed();
    await getPool().query(
      `INSERT INTO org_members (org_id, user_id, role)
       SELECT org_id, $1, 'admin' FROM events WHERE id = $2`,
      [w.co, w.solo],
    );
    const ids = (await listEventsForUser(w.co)).map((e) => e.id);
    expect(ids).toEqual([w.solo]);
  });
});

describe("other organizer rules", () => {
  it("won't let a co-organizer RSVP to their own event", async () => {
    const w = await seed();
    await getPool().query(
      "UPDATE events SET published_at = now() WHERE id = $1",
      [w.solo],
    );
    expect(await createRsvp(w.solo, w.co)).toEqual({ error: "own_event" });
  });

  it("invites co-organizers to the organizer Slack channel", async () => {
    const w = await seed();
    await getPool().query(
      "UPDATE users SET slack_id = 'U' || id WHERE id = ANY($1)",
      [[w.co, w.prog]],
    );
    await inviteOrganizers({ channelId: "C123" });
    const { rows } = await getPool().query(
      "SELECT payload->>'userId' AS user_id FROM outbox WHERE kind = 'organizer_invite'",
    );
    expect(rows.map((r) => Number(r.user_id)).sort()).toEqual(
      [w.co, w.prog].sort(),
    );
  });

  it("warns co-organizers before the event's custom domain expires", async () => {
    const w = await seed();
    const now = new Date("2027-01-01T00:00:00Z");
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.club.org', 'active', '2027-01-05T00:00:00Z')`,
      [w.solo],
    );
    await expireAndWarn(now, { deleteHostname: async () => {} });
    const { rows } = await getPool().query(
      "SELECT payload->>'userId' AS user_id FROM outbox WHERE kind = 'domain_expiring'",
    );
    expect(rows.map((r) => Number(r.user_id)).sort()).toEqual(
      [w.owner, w.co].sort(),
    );
  });

  it("lets a program's co-organizer add sub-RSVPs, but no one else added elsewhere", async () => {
    const w = await seed();
    const { rows } = await getPool().query(
      "SELECT org_id FROM events WHERE id = $1",
      [w.program],
    );
    const sub = (slug: string) => ({
      orgId: Number(rows[0].org_id),
      parentId: w.program,
      slug,
      title: "Workshop",
      kind: "ysws" as const,
      startsAt: null,
    });
    expect(await createEvent(w.prog, sub("workshop"))).toMatchObject({
      ok: true,
    });
    expect(await createEvent(w.co, sub("sneaky"))).toEqual({
      ok: false,
      reason: "not_member",
    });
  });
});

import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { queueChannelInvites, reinviteEvent } from "@/lib/channel-invites";
import { closePool, getPool } from "@/lib/db";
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

let orgId: number;

async function makeOrg(): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  return Number(rows[0].id);
}

async function makeUser(handle: string, slackId: string | null) {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, slack_id) VALUES ($1, $2, $3) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, slackId],
  );
  return Number(rows[0].id);
}

async function makeEvent(
  slug: string,
  opts: { channel?: string | null; cancelled?: boolean } = {},
): Promise<number> {
  if (!orgId) orgId = await makeOrg();
  const { rows } = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, slack_channel_id, cancelled_at)
     VALUES (now(), $1, $2, 'Event', now() + interval '7 days', 'ysws', $3, $4) RETURNING id`,
    [
      orgId,
      slug,
      opts.channel === undefined ? "C0EVENT01" : opts.channel,
      opts.cancelled ? new Date() : null,
    ],
  );
  return Number(rows[0].id);
}

// Inserted directly so no invites are queued, like RSVPs made before this
// feature existed.
async function makeRsvp(
  eventId: number,
  userId: number,
  status: "confirmed" | "waitlisted" | "cancelled" = "confirmed",
): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, $3) RETURNING id",
    [eventId, userId, status],
  );
  return Number(rows[0].id);
}

async function invites(): Promise<
  { rsvpId: number; channelId: string; key: string }[]
> {
  const { rows } = await getPool().query(
    "SELECT payload, dedupe_key FROM outbox WHERE kind = 'channel_invite' ORDER BY id",
  );
  return rows.map((r) => ({
    rsvpId: Number(r.payload.rsvpId),
    channelId: r.payload.channelId,
    key: r.dedupe_key,
  }));
}

beforeEach(() => {
  orgId = 0;
});

describe("queueChannelInvites", () => {
  it("backfills confirmed RSVPs from before the feature existed", async () => {
    const eventId = await makeEvent("event-1");
    const ada = await makeUser("ada", "U0ADA0001");
    const grace = await makeUser("grace", "U0GRACE01");
    const a = await makeRsvp(eventId, ada);
    const g = await makeRsvp(eventId, grace);

    expect(await queueChannelInvites(getPool(), { eventId })).toBe(2);
    expect(await invites()).toEqual([
      { rsvpId: a, channelId: "C0EVENT01", key: `channel_invite:${a}:C0EVENT01` },
      { rsvpId: g, channelId: "C0EVENT01", key: `channel_invite:${g}:C0EVENT01` },
    ]);
  });

  it("skips waitlisted, cancelled and Slack-less RSVPs", async () => {
    const eventId = await makeEvent("event-1");
    await makeRsvp(eventId, await makeUser("w", "U0WAIT001"), "waitlisted");
    await makeRsvp(eventId, await makeUser("c", "U0CANC001"), "cancelled");
    await makeRsvp(eventId, await makeUser("n", null));

    expect(await queueChannelInvites(getPool(), { eventId })).toBe(0);
    expect(await invites()).toEqual([]);
  });

  it("skips events with no channel and cancelled events", async () => {
    const ada = await makeUser("ada", "U0ADA0001");
    await makeRsvp(await makeEvent("none", { channel: null }), ada);
    await makeRsvp(await makeEvent("gone", { cancelled: true }), ada);

    expect(await queueChannelInvites(getPool(), { all: true })).toBe(0);
  });

  it("queues nothing new when run again", async () => {
    const eventId = await makeEvent("event-1");
    await makeRsvp(eventId, await makeUser("ada", "U0ADA0001"));

    expect(await queueChannelInvites(getPool(), { eventId })).toBe(1);
    expect(await queueChannelInvites(getPool(), { eventId })).toBe(0);
    expect(await queueChannelInvites(getPool(), { all: true })).toBe(0);
    expect(await invites()).toHaveLength(1);
  });

  it("invites everyone again when the channel changes", async () => {
    const eventId = await makeEvent("event-1");
    const a = await makeRsvp(eventId, await makeUser("ada", "U0ADA0001"));
    await queueChannelInvites(getPool(), { eventId });

    await getPool().query(
      "UPDATE events SET slack_channel_id = 'C0NEWCHAN' WHERE id = $1",
      [eventId],
    );
    expect(await queueChannelInvites(getPool(), { eventId })).toBe(1);
    expect((await invites()).at(-1)).toEqual({
      rsvpId: a,
      channelId: "C0NEWCHAN",
      key: `channel_invite:${a}:C0NEWCHAN`,
    });
  });

  it("is not blocked by old per-RSVP invite jobs", async () => {
    const eventId = await makeEvent("event-1");
    const a = await makeRsvp(eventId, await makeUser("ada", "U0ADA0001"));
    await getPool().query(
      `INSERT INTO outbox (channel, kind, payload, dedupe_key, status)
       VALUES ('slack', 'channel_invite', $1, $2, 'sent')`,
      [{ rsvpId: a }, `channel_invite:${a}`],
    );
    expect(await queueChannelInvites(getPool(), { eventId })).toBe(1);
  });

  it("limits the scope to one event or one RSVP", async () => {
    const ada = await makeUser("ada", "U0ADA0001");
    const grace = await makeUser("grace", "U0GRACE01");
    const e1 = await makeEvent("event-1");
    const e2 = await makeEvent("event-2");
    const a = await makeRsvp(e1, ada);
    await makeRsvp(e1, grace);
    await makeRsvp(e2, ada);

    expect(await queueChannelInvites(getPool(), { rsvpId: a })).toBe(1);
    expect(await queueChannelInvites(getPool(), { eventId: e1 })).toBe(1);
    expect(await queueChannelInvites(getPool(), { all: true })).toBe(1);
  });
});

describe("reinviteEvent", () => {
  async function statusOf(key: string) {
    const { rows } = await getPool().query(
      "SELECT status, attempts, last_error FROM outbox WHERE dedupe_key = $1",
      [key],
    );
    return rows[0];
  }

  it("retries invites that died before the bot had the scope", async () => {
    const eventId = await makeEvent("event-1");
    const a = await makeRsvp(eventId, await makeUser("ada", "U0ADA0001"));
    await queueChannelInvites(getPool(), { eventId });
    const key = `channel_invite:${a}:C0EVENT01`;
    await getPool().query(
      "UPDATE outbox SET status = 'failed', attempts = 1, last_error = 'slack: missing_scope' WHERE dedupe_key = $1",
      [key],
    );

    expect(await reinviteEvent(getPool(), eventId)).toBe(1);
    expect(await statusOf(key)).toEqual({
      status: "pending",
      attempts: 0,
      last_error: null,
    });
  });

  it("queues people who were never invited", async () => {
    const eventId = await makeEvent("event-1");
    await makeRsvp(eventId, await makeUser("ada", "U0ADA0001"));
    expect(await reinviteEvent(getPool(), eventId)).toBe(1);
    expect(await invites()).toHaveLength(1);
  });

  it("leaves sent invites alone", async () => {
    const eventId = await makeEvent("event-1");
    const a = await makeRsvp(eventId, await makeUser("ada", "U0ADA0001"));
    await queueChannelInvites(getPool(), { eventId });
    await getPool().query(
      "UPDATE outbox SET status = 'sent' WHERE dedupe_key = $1",
      [`channel_invite:${a}:C0EVENT01`],
    );
    expect(await reinviteEvent(getPool(), eventId)).toBe(0);
  });

  it("does not retry dead invites for an old channel, other events, or cancelled RSVPs", async () => {
    const ada = await makeUser("ada", "U0ADA0001");
    const grace = await makeUser("grace", "U0GRACE01");
    const e1 = await makeEvent("event-1");
    const e2 = await makeEvent("event-2");
    const a = await makeRsvp(e1, ada);
    const g = await makeRsvp(e1, grace);
    const other = await makeRsvp(e2, ada);
    await queueChannelInvites(getPool(), { all: true });
    await getPool().query(
      "UPDATE outbox SET status = 'failed' WHERE kind = 'channel_invite'",
    );
    await getPool().query(
      "UPDATE rsvps SET status = 'cancelled' WHERE id = $1",
      [g],
    );
    await getPool().query(
      "UPDATE events SET slack_channel_id = 'C0NEWCHAN' WHERE id = $1",
      [e1],
    );

    // Only Ada's invite to the new channel is queued; the old-channel job,
    // Grace's cancelled RSVP and the other event stay dead.
    expect(await reinviteEvent(getPool(), e1)).toBe(1);
    expect((await statusOf(`channel_invite:${a}:C0EVENT01`)).status).toBe("failed");
    expect((await statusOf(`channel_invite:${g}:C0EVENT01`)).status).toBe("failed");
    expect((await statusOf(`channel_invite:${other}:C0EVENT01`)).status).toBe("failed");
    expect((await statusOf(`channel_invite:${a}:C0NEWCHAN`)).status).toBe("pending");
  });
});


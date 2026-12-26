import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { createOrg } from "@/lib/events";
import { inviteOrganizers } from "@/lib/organizer-invite";
import { markSignedUp } from "@/lib/users";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const CHANNEL = "C0ORGANIZERS";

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

async function makeUsers(slackIds: (string | null)[]): Promise<number[]> {
  const ids: number[] = [];
  for (const [i, slackId] of slackIds.entries()) {
    const { rows } = await getPool().query(
      "INSERT INTO users (hca_id, email, slack_id) VALUES ($1, $2, $3) RETURNING id",
      [`ident!${i}`, `user${i}@example.com`, slackId],
    );
    ids.push(Number(rows[0].id));
  }
  return ids;
}

let orgCount = 0;
async function makeOrganizer(userId: number): Promise<void> {
  orgCount++;
  const { rows } = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', $1) RETURNING id",
    [`club-${orgCount}`],
  );
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [rows[0].id, userId],
  );
}

async function outboxRows() {
  const { rows } = await getPool().query(
    "SELECT channel, kind, payload, dedupe_key, status FROM outbox ORDER BY id",
  );
  return rows;
}

describe("inviteOrganizers", () => {
  it("invites organizers with a Slack ID, and never attendees", async () => {
    // The middle user never joins an org: an attendee.
    const [organizer, , noSlack] = await makeUsers(["U0ORG", "U0ATT", null]);
    await makeOrganizer(organizer);
    await makeOrganizer(noSlack);

    expect(await inviteOrganizers({ channelId: CHANNEL })).toBe(1);
    expect(await outboxRows()).toEqual([
      {
        channel: "slack",
        kind: "organizer_invite",
        payload: { userId: organizer, channelId: CHANNEL },
        dedupe_key: `organizer_channel:${organizer}`,
        status: "pending",
      },
    ]);
  });

  it("invites people who signed up for the platform, unless banned", async () => {
    const [signedUp, banned] = await makeUsers(["U0NEW", "U0BAN", "U0ATT"]);
    await markSignedUp(signedUp);
    await markSignedUp(banned);
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      banned,
    ]);
    expect(await inviteOrganizers({ channelId: CHANNEL })).toBe(1);
    expect(await outboxRows()).toMatchObject([
      { payload: { userId: signedUp, channelId: CHANNEL } },
    ]);
  });

  it("with a userId, queues only that person", async () => {
    const [a, b] = await makeUsers(["U0A", "U0B"]);
    await makeOrganizer(a);
    await makeOrganizer(b);
    expect(await inviteOrganizers({ userId: b, channelId: CHANNEL })).toBe(1);
    expect((await outboxRows()).map((row) => row.payload.userId)).toEqual([b]);
  });

  it("is safe to run on every startup and every login", async () => {
    const [a] = await makeUsers(["U0A"]);
    await makeOrganizer(a);
    expect(await inviteOrganizers({ channelId: CHANNEL })).toBe(1);
    expect(await inviteOrganizers({ channelId: CHANNEL })).toBe(0);
    expect(await inviteOrganizers({ userId: a, channelId: CHANNEL })).toBe(0);
    expect(await outboxRows()).toHaveLength(1);
  });

  it("picks up an organizer who added a Slack ID later", async () => {
    const [a] = await makeUsers([null]);
    await makeOrganizer(a);
    expect(await inviteOrganizers({ channelId: CHANNEL })).toBe(0);
    await getPool().query("UPDATE users SET slack_id = 'U0A' WHERE id = $1", [
      a,
    ]);
    expect(await inviteOrganizers({ channelId: CHANNEL })).toBe(1);
  });

  it("does nothing when no organizer channel is configured", async () => {
    const [a] = await makeUsers(["U0A"]);
    await makeOrganizer(a);
    const saved = process.env.SLACK_ORGANIZER_CHANNEL_ID;
    delete process.env.SLACK_ORGANIZER_CHANNEL_ID;
    try {
      expect(await inviteOrganizers()).toBe(0);
      expect(await inviteOrganizers({ channelId: "" })).toBe(0);
    } finally {
      if (saved !== undefined) process.env.SLACK_ORGANIZER_CHANNEL_ID = saved;
    }
    expect(await outboxRows()).toEqual([]);
  });
});

describe("createOrg", () => {
  it("queues an organizer channel invite for whoever creates the org", async () => {
    const [a] = await makeUsers(["U0A"]);
    const saved = process.env.SLACK_ORGANIZER_CHANNEL_ID;
    process.env.SLACK_ORGANIZER_CHANNEL_ID = CHANNEL;
    try {
      expect(await createOrg(a, { name: "Club", slug: "club" })).toMatchObject({
        ok: true,
      });
    } finally {
      if (saved === undefined) delete process.env.SLACK_ORGANIZER_CHANNEL_ID;
      else process.env.SLACK_ORGANIZER_CHANNEL_ID = saved;
    }
    expect(await outboxRows()).toMatchObject([
      { payload: { userId: a }, dedupe_key: `organizer_channel:${a}` },
    ]);
  });
});

describe("migration 012", () => {
  it("drops old undelivered invites but keeps sent ones", async () => {
    const [a, b, c] = await makeUsers(["U0A", "U0B", "U0C"]);
    await getPool().query(
      `INSERT INTO outbox (channel, kind, payload, status, dedupe_key) VALUES
         ('slack', 'organizer_invite', '{}', 'pending', $1),
         ('slack', 'organizer_invite', '{}', 'failed', $2),
         ('slack', 'organizer_invite', '{}', 'sent', $3)`,
      [
        `organizer_invite:${a}`,
        `organizer_invite:${b}`,
        `organizer_invite:${c}`,
      ],
    );
    await getPool().query(
      readFileSync(
        resolve(__dirname, "../migrations/012_organizer_invites_only.sql"),
        "utf8",
      ),
    );
    expect((await outboxRows()).map((row) => row.dedupe_key)).toEqual([
      `organizer_invite:${c}`,
    ]);
  });
});

describe("migration 028", () => {
  it("counts past sign-ins as sign-ups, except people who RSVPed", async () => {
    const [organizer, signedIn, attendee, apiOnly] = await makeUsers([
      "U0ORG",
      "U0IN",
      "U0ATT",
      "U0API",
    ]);
    await makeOrganizer(organizer);
    await getPool().query(
      "UPDATE users SET last_login_at = now() WHERE id <> $1",
      [apiOnly],
    );
    await getPool().query(
      `WITH e AS (
         INSERT INTO events (org_id, slug, title, kind, starts_at)
         SELECT org_id, 'party', 'Party', 'irl', now() FROM org_members RETURNING id)
       INSERT INTO rsvps (event_id, user_id, status)
       SELECT id, $1, 'cancelled' FROM e`,
      [attendee],
    );
    // resetDb keeps the schema, so undo the column to run the file again.
    await getPool().query("ALTER TABLE users DROP COLUMN signed_up_at");
    await getPool().query(
      readFileSync(
        resolve(__dirname, "../migrations/028_signed_up_at.sql"),
        "utf8",
      ),
    );
    const { rows } = await getPool().query(
      "SELECT id FROM users WHERE signed_up_at IS NOT NULL ORDER BY id",
    );
    expect(rows.map((row) => Number(row.id))).toEqual([organizer, signedIn]);
  });
});

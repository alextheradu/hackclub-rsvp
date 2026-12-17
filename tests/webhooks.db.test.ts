import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { enqueue } from "@/lib/outbox";
import {
  createWebhook,
  listWebhooks,
  MAX_WEBHOOKS_PER_EVENT,
  revokeWebhook,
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

async function makeUser(handle: string) {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email) VALUES ($1, $2) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`],
  );
  return Number(rows[0].id);
}

// An event whose org has one organizer, plus someone outside it.
async function setup() {
  const eventId = Number(await makeEvent());
  const organizer = await makeUser("organizer");
  const outsider = await makeUser("outsider");
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) SELECT org_id, $1, 'owner' FROM events WHERE id = $2",
    [organizer, eventId],
  );
  return { eventId, organizer, outsider };
}

async function makeEvent() {
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const event = await getPool().query(
    `INSERT INTO events (org_id, slug, title, starts_at, kind)
     VALUES ($1, 'my-event', 'My Event', now() + interval '7 days', 'ysws') RETURNING id`,
    [org.rows[0].id],
  );
  return event.rows[0].id as string;
}

describe("webhook schema", () => {
  it("stores endpoints and drops them with their event", async () => {
    const eventId = await makeEvent();
    await getPool().query(
      "INSERT INTO webhook_endpoints (event_id, url, secret) VALUES ($1, 'https://example.com/hook', 'whsec_x')",
      [eventId],
    );
    await getPool().query("DELETE FROM events WHERE id = $1", [eventId]);
    const { rowCount } = await getPool().query(
      "SELECT 1 FROM webhook_endpoints",
    );
    expect(rowCount).toBe(0);
  });

  it("lets the outbox hold webhook jobs, and still rejects unknown channels", async () => {
    expect(
      await enqueue(getPool(), {
        channel: "webhook",
        kind: "rsvp.created",
        payload: {},
      }),
    ).toBe(true);
    await expect(
      getPool().query(
        "INSERT INTO outbox (channel, kind, payload) VALUES ('fax', 'x', '{}')",
      ),
    ).rejects.toThrow(/outbox_channel_check/);
  });
});

describe("webhook endpoints", () => {
  it("creates an endpoint with a one-time secret and lists it without one", async () => {
    const { eventId, organizer } = await setup();
    const made = await createWebhook(
      organizer,
      eventId,
      "https://example.com/hook",
    );
    if (!made.ok) throw new Error(made.reason);
    expect(made.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);

    const listed = await listWebhooks(organizer, eventId);
    expect(listed).toEqual([
      {
        id: made.id,
        url: "https://example.com/hook",
        createdAt: expect.any(Date),
      },
    ]);
    expect(JSON.stringify(listed)).not.toContain(made.secret);
  });

  it("rejects bad URLs before touching the database", async () => {
    const { eventId, organizer } = await setup();
    expect(
      await createWebhook(organizer, eventId, "http://example.com"),
    ).toEqual({ ok: false, reason: "https" });
  });

  it("keeps outsiders out", async () => {
    const { eventId, organizer, outsider } = await setup();
    expect(
      await createWebhook(outsider, eventId, "https://example.com/hook"),
    ).toEqual({ ok: false, reason: "not_member" });
    expect(await listWebhooks(outsider, eventId)).toBeNull();

    const made = await createWebhook(
      organizer,
      eventId,
      "https://example.com/hook",
    );
    if (!made.ok) throw new Error(made.reason);
    expect(await revokeWebhook(outsider, eventId, made.id)).toBe(false);
    expect(await listWebhooks(organizer, eventId)).toHaveLength(1);
  });

  it("caps live endpoints per event, and revoking frees a slot", async () => {
    const { eventId, organizer } = await setup();
    const ids: number[] = [];
    for (let i = 0; i < MAX_WEBHOOKS_PER_EVENT; i++) {
      const made = await createWebhook(
        organizer,
        eventId,
        `https://example.com/${i}`,
      );
      if (!made.ok) throw new Error(made.reason);
      ids.push(made.id);
    }
    expect(
      await createWebhook(organizer, eventId, "https://example.com/extra"),
    ).toEqual({ ok: false, reason: "limit" });

    expect(await revokeWebhook(organizer, eventId, ids[0])).toBe(true);
    expect(await revokeWebhook(organizer, eventId, ids[0])).toBe(false);
    expect(
      (await createWebhook(organizer, eventId, "https://example.com/extra")).ok,
    ).toBe(true);
  });
});

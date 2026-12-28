import { resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closePool, getPool } from "@/lib/db";
import { enqueue } from "@/lib/outbox";
import { cancelRsvp, createRsvp, letIn, updateAnswers } from "@/lib/rsvps";
import {
  createWebhook,
  listWebhooks,
  MAX_WEBHOOKS_PER_EVENT,
  revokeWebhook,
  sendTestWebhook,
} from "@/lib/webhooks";
import { signWebhook, webhookSender } from "@/lib/webhook-sender";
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
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
     VALUES (now(), $1, 'my-event', 'My Event', now() + interval '7 days', 'ysws') RETURNING id`,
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

describe("webhookSender", () => {
  async function endpoint() {
    const { eventId, organizer } = await setup();
    const made = await createWebhook(
      organizer,
      eventId,
      "https://example.com/hook",
    );
    if (!made.ok) throw new Error(made.reason);
    return { ...made, eventId, organizer };
  }

  const job = (endpointId: number) => ({
    id: 7,
    channel: "webhook" as const,
    kind: "rsvp.created",
    payload: { endpointId, type: "rsvp.created", data: { rsvp: { id: 1 } } },
    attempts: 0,
  });

  it("posts a signed JSON body to the endpoint", async () => {
    const hook = await endpoint();
    const calls: {
      url: string;
      headers: Record<string, string>;
      body: string;
    }[] = [];
    const send = webhookSender({
      now: () => new Date("2026-12-16T00:00:00Z"),
      post: async (url, headers, body) => {
        calls.push({ url, headers, body });
        return 204;
      },
    });
    await send(job(hook.id));

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe("https://example.com/hook");
    expect(JSON.parse(call.body)).toEqual({
      id: "whd_7",
      type: "rsvp.created",
      sent_at: "2026-12-16T00:00:00.000Z",
      data: { rsvp: { id: 1 } },
    });
    const t = Date.parse("2026-12-16T00:00:00Z") / 1000;
    expect(call.headers["Rsvp-Signature"]).toBe(
      signWebhook(hook.secret, call.body, t),
    );
    expect(call.headers["Content-Type"]).toBe("application/json");
  });

  it("throws on a non-2xx answer so the outbox retries", async () => {
    const hook = await endpoint();
    const send = webhookSender({
      now: () => new Date(),
      post: async () => 500,
    });
    await expect(send(job(hook.id))).rejects.toThrow(/answered 500/);
  });

  it("refuses, for good, a host that resolves to a private address", async () => {
    const { eventId } = await setup();
    // Skips createWebhook's checks, like a public name that later re-points.
    const { rows } = await getPool().query(
      "INSERT INTO webhook_endpoints (event_id, url, secret) VALUES ($1, 'https://localhost/hook', 's') RETURNING id",
      [eventId],
    );
    await expect(
      webhookSender()(job(Number(rows[0].id))),
    ).rejects.toMatchObject({
      retryable: false,
      message: expect.stringMatching(/private address/),
    });
  });

  it("skips endpoints revoked after the job was queued", async () => {
    const hook = await endpoint();
    await revokeWebhook(hook.organizer, hook.eventId, hook.id);
    let posted = false;
    const send = webhookSender({
      now: () => new Date(),
      post: async () => {
        posted = true;
        return 200;
      },
    });
    await send(job(hook.id));
    expect(posted).toBe(false);
  });
});

describe("queued webhook events", () => {
  async function webhookJobs() {
    const { rows } = await getPool().query(
      "SELECT kind, payload FROM outbox WHERE channel = 'webhook' ORDER BY id",
    );
    return rows as {
      kind: string;
      payload: {
        endpointId: number;
        type: string;
        data: {
          event: { slug: string; parent: string | null };
          rsvp: { id: number; status: string; answers: unknown };
        };
      };
    }[];
  }

  async function withEndpoint(capacity: number | null = null) {
    const ctx = await setup();
    await getPool().query("UPDATE events SET capacity = $1", [capacity]);
    const made = await createWebhook(
      ctx.organizer,
      ctx.eventId,
      "https://example.com/hook",
    );
    if (!made.ok) throw new Error(made.reason);
    return { ...ctx, endpointId: made.id };
  }

  it("queues rsvp.created with a snapshot of the RSVP", async () => {
    const { eventId, endpointId } = await withEndpoint();
    const ada = await makeUser("ada");
    const made = await createRsvp(eventId, ada);
    if ("error" in made) throw new Error(made.error);

    expect(await webhookJobs()).toEqual([
      {
        kind: "rsvp.created",
        payload: {
          endpointId,
          type: "rsvp.created",
          data: {
            event: { slug: "my-event", parent: null },
            rsvp: expect.objectContaining({
              id: made.id,
              status: "confirmed",
              attendee: expect.objectContaining({ email: "ada@example.com" }),
            }),
          },
        },
      },
    ]);
  });

  it("queues rsvp.cancelled, then rsvp.promoted for whoever gets the seat", async () => {
    const { eventId } = await withEndpoint(1);
    const ada = await makeUser("ada");
    const bob = await makeUser("bob");
    await createRsvp(eventId, ada);
    const waiting = await createRsvp(eventId, bob);
    if ("error" in waiting) throw new Error(waiting.error);
    expect(waiting.status).toBe("waitlisted");

    await cancelRsvp(eventId, ada);
    const jobs = await webhookJobs();
    expect(jobs.map((j) => [j.kind, j.payload.data.rsvp.status])).toEqual([
      ["rsvp.created", "confirmed"],
      ["rsvp.created", "waitlisted"],
      ["rsvp.cancelled", "cancelled"],
      ["rsvp.promoted", "confirmed"],
    ]);
    expect(jobs[3].payload.data.rsvp.id).toBe(waiting.id);

    await cancelRsvp(eventId, ada); // Already cancelled: no second event.
    expect(await webhookJobs()).toHaveLength(4);
  });

  it("queues rsvp.promoted when an organizer lets someone in", async () => {
    const { eventId, organizer } = await withEndpoint(1);
    await createRsvp(eventId, await makeUser("ada"));
    const waiting = await createRsvp(eventId, await makeUser("bob"));
    if ("error" in waiting) throw new Error(waiting.error);
    await letIn(organizer, eventId, waiting.id);
    const last = (await webhookJobs()).at(-1)!;
    expect(last.kind).toBe("rsvp.promoted");
    expect(last.payload.data.rsvp).toMatchObject({
      id: waiting.id,
      status: "confirmed",
    });
  });

  it("queues rsvp.updated for every saved edit, and none for a rejected one", async () => {
    const { eventId } = await withEndpoint();
    await getPool().query("UPDATE events SET questions = $1", [
      JSON.stringify([
        { id: "gh", label: "GitHub", type: "text", required: true },
      ]),
    ]);
    const ada = await makeUser("ada");
    const made = await createRsvp(eventId, ada, { gh: "ada" });
    if ("error" in made) throw new Error(made.error);

    await updateAnswers(eventId, ada, { gh: "lovelace" });
    await updateAnswers(eventId, ada, { gh: "" });
    await updateAnswers(eventId, ada, { gh: "countess" });
    const jobs = await webhookJobs();
    expect(jobs.map((j) => [j.kind, j.payload.data.rsvp.answers])).toEqual([
      ["rsvp.created", { gh: "ada" }],
      ["rsvp.updated", { gh: "lovelace" }],
      ["rsvp.updated", { gh: "countess" }],
    ]);
    expect(jobs[2].payload.data.rsvp.id).toBe(made.id);
  });

  it("queues nothing without a live endpoint", async () => {
    const { eventId, organizer, endpointId } = await withEndpoint();
    await revokeWebhook(organizer, eventId, endpointId);
    await createRsvp(eventId, await makeUser("ada"));
    expect(await webhookJobs()).toEqual([]);
  });

  it("queues one job per live endpoint", async () => {
    const { eventId, organizer } = await withEndpoint();
    const second = await createWebhook(
      organizer,
      eventId,
      "https://example.org/hook",
    );
    if (!second.ok) throw new Error(second.reason);
    await createRsvp(eventId, await makeUser("ada"));
    const ids = (await webhookJobs()).map((j) => j.payload.endpointId);
    expect(ids).toHaveLength(2);
    expect(ids).toContain(second.id);
  });

  // A published sub-RSVP "kickoff" under the event; requireParent sets the
  // program's "RSVP here first" switch.
  async function addSub(eventId: number, requireParent = false) {
    await getPool().query(
      "UPDATE events SET subs_require_parent = $2 WHERE id = $1",
      [eventId, requireParent],
    );
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff', now() + interval '3 days', 'ysws'
       FROM events WHERE id = $1 RETURNING id`,
      [eventId],
    );
    return Number(rows[0].id);
  }

  it("tells the program's endpoint about RSVPs to its sub-RSVPs", async () => {
    const { eventId, endpointId } = await withEndpoint();
    const subId = await addSub(eventId);
    const ada = await makeUser("ada");
    const made = await createRsvp(subId, ada);
    if ("error" in made) throw new Error(made.error);

    expect(await webhookJobs()).toEqual([
      {
        kind: "rsvp.created",
        payload: {
          endpointId,
          type: "rsvp.created",
          data: {
            event: { slug: "kickoff", parent: "my-event" },
            rsvp: expect.objectContaining({ id: made.id }),
          },
        },
      },
    ]);
  });

  it("reports each sub-RSVP cancelled when someone leaves the program", async () => {
    const { eventId } = await withEndpoint();
    const subId = await addSub(eventId, true);
    const ada = await makeUser("ada");
    await createRsvp(eventId, ada);
    await createRsvp(subId, ada);
    await cancelRsvp(eventId, ada);

    const cancelled = (await webhookJobs()).filter(
      (job) => job.kind === "rsvp.cancelled",
    );
    expect(cancelled.map((job) => job.payload.data.event)).toEqual([
      { slug: "my-event", parent: null },
      { slug: "kickoff", parent: "my-event" },
    ]);
  });

  it("doesn't send a sub-RSVP's news to another program's endpoint", async () => {
    const { eventId } = await withEndpoint();
    const other = await getPool().query(
      `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
       SELECT now(), org_id, 'other-ysws', 'Other', now() + interval '7 days', 'ysws'
       FROM events WHERE id = $1 RETURNING id`,
      [eventId],
    );
    const subId = await addSub(Number(other.rows[0].id));
    await createRsvp(subId, await makeUser("ada"));
    expect(await webhookJobs()).toEqual([]);
  });
});

describe("a banned organizer's webhook", () => {
  it("hears nothing more until the ban is lifted", async () => {
    const { eventId, organizer, outsider } = await setup();
    await createWebhook(organizer, eventId, "https://example.com/hook");
    const jobs = async () =>
      (
        await getPool().query(
          "SELECT id, channel, kind, payload FROM outbox WHERE channel = 'webhook' ORDER BY id",
        )
      ).rows;
    await createRsvp(eventId, outsider);
    const [before] = await jobs();
    const ban = (on: boolean) =>
      getPool().query(
        "UPDATE users SET banned_at = CASE WHEN $1 THEN now() END WHERE id = $2",
        [on, organizer],
      );
    const post = vi.fn(async () => 200);
    const send = webhookSender({ post, now: () => new Date() });

    await ban(true);
    await send(before);
    expect(post).not.toHaveBeenCalled();
    await cancelRsvp(eventId, outsider);
    expect(await jobs()).toHaveLength(1);

    await ban(false);
    await send(before);
    expect(post).toHaveBeenCalledOnce();
  });
});

describe("sendTestWebhook", () => {
  it("queues a webhook.test for a live endpoint, for org members only", async () => {
    const { eventId, organizer, outsider } = await setup();
    const made = await createWebhook(
      organizer,
      eventId,
      "https://example.com/hook",
    );
    if (!made.ok) throw new Error(made.reason);

    expect(await sendTestWebhook(outsider, eventId, made.id)).toBe(false);
    expect(await sendTestWebhook(organizer, eventId, made.id)).toBe(true);
    const { rows } = await getPool().query(
      "SELECT kind, payload FROM outbox WHERE channel = 'webhook'",
    );
    expect(rows).toEqual([
      {
        kind: "webhook.test",
        payload: {
          endpointId: made.id,
          type: "webhook.test",
          data: { event: { slug: "my-event", parent: null } },
        },
      },
    ]);

    await revokeWebhook(organizer, eventId, made.id);
    expect(await sendTestWebhook(organizer, eventId, made.id)).toBe(false);
  });
});

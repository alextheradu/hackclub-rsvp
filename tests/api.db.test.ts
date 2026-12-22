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
import { GET as getEvent } from "@/app/api/v1/events/[slug]/route";
import {
  DELETE as deleteRsvp,
  GET as getRsvp,
} from "@/app/api/v1/events/[slug]/rsvps/[id]/route";
import {
  GET as listRsvps,
  POST as postRsvp,
} from "@/app/api/v1/events/[slug]/rsvps/route";
import { IP_LIMIT_PER_MINUTE } from "@/lib/api/http";
import {
  authenticateApiKey,
  createApiKey,
  listApiKeys,
  MAX_KEYS_PER_EVENT,
  revokeApiKey,
} from "@/lib/api-keys";
import { closePool, getPool } from "@/lib/db";
import { createRsvp } from "@/lib/rsvps";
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
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closePool();
});

async function makeUser(handle: string, eligible: boolean | null = null) {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name, ysws_eligible) VALUES ($1, $2, $3, $4) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle, eligible],
  );
  return Number(rows[0].id);
}

async function makeEvent(
  orgId: number,
  slug: string,
  capacity: number | null = null,
) {
  const { rows } = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity)
     VALUES (now(), $1, $2, 'My Event', now() + interval '7 days', 'ysws', $3) RETURNING id`,
    [orgId, slug, capacity],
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
  const eventId = await makeEvent(orgId, "my-event", capacity);
  const created = await createApiKey(organizer, eventId, "Server");
  if (!created.ok) throw new Error("could not create key");
  return { organizer, outsider, orgId, eventId, key: created.key };
}

function req(
  path: string,
  opts: { key?: string; method?: string; body?: unknown } = {},
): Request {
  const headers = new Headers();
  if (opts.key) headers.set("authorization", `Bearer ${opts.key}`);
  return new Request(`https://hackclub.rsvp/api/v1${path}`, {
    method: opts.method ?? "GET",
    headers,
    body:
      opts.body === undefined
        ? undefined
        : typeof opts.body === "string"
          ? opts.body
          : JSON.stringify(opts.body),
  });
}

function params<T>(value: T) {
  return { params: Promise.resolve(value) };
}

const EVENT = params({ slug: "my-event" });

// Stands in for Hack Club Auth: each token maps to a userinfo response.
function stubHca(tokens: Record<string, object | number>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get("authorization") ?? "";
      const answer = tokens[auth.replace("Bearer ", "")];
      if (answer === undefined) return new Response("no", { status: 401 });
      if (typeof answer === "number") {
        return new Response("down", { status: answer });
      }
      return Response.json(answer);
    }),
  );
}

describe("api keys", () => {
  it("creates a key that authenticates to its event", async () => {
    const { eventId, key } = await setup();
    expect(key).toMatch(/^rsvp_[A-Za-z0-9_-]{43}$/);
    expect(await authenticateApiKey(key)).toMatchObject({ eventId });
  });

  it("stores a hash, never the key", async () => {
    const { key } = await setup();
    const { rows } = await getPool().query("SELECT * FROM api_keys");
    expect(JSON.stringify(rows)).not.toContain(key);
    expect(rows[0].prefix).toBe(key.slice(0, 11));
  });

  it("rejects unknown and malformed keys", async () => {
    await setup();
    expect(await authenticateApiKey("rsvp_" + "a".repeat(43))).toBeNull();
    expect(await authenticateApiKey("nope")).toBeNull();
  });

  it("won't create a key for someone outside the org", async () => {
    const { outsider, eventId } = await setup();
    expect(await createApiKey(outsider, eventId, "Mine")).toEqual({
      ok: false,
      reason: "not_member",
    });
    expect(await listApiKeys(outsider, eventId)).toBeNull();
  });

  it("requires a name", async () => {
    const { organizer, eventId } = await setup();
    expect(await createApiKey(organizer, eventId, "  ")).toEqual({
      ok: false,
      reason: "name",
    });
  });

  it("caps live keys per event, and revoking frees a slot", async () => {
    const { organizer, eventId } = await setup();
    for (let i = 1; i < MAX_KEYS_PER_EVENT; i++) {
      expect((await createApiKey(organizer, eventId, `k${i}`)).ok).toBe(true);
    }
    expect(await createApiKey(organizer, eventId, "extra")).toEqual({
      ok: false,
      reason: "limit",
    });
    const keys = await listApiKeys(organizer, eventId);
    expect(await revokeApiKey(organizer, eventId, keys![0].id)).toBe(true);
    expect((await createApiKey(organizer, eventId, "extra")).ok).toBe(true);
  });

  it("revoking stops the key working and hides it from the list", async () => {
    const { organizer, outsider, eventId, key } = await setup();
    const [listed] = (await listApiKeys(organizer, eventId))!;
    expect(await revokeApiKey(outsider, eventId, listed.id)).toBe(false);
    expect(await authenticateApiKey(key)).not.toBeNull();
    expect(await revokeApiKey(organizer, eventId, listed.id)).toBe(true);
    expect(await authenticateApiKey(key)).toBeNull();
    expect(await listApiKeys(organizer, eventId)).toEqual([]);
  });

  it("records when a key was last used", async () => {
    const { organizer, eventId, key } = await setup();
    expect((await listApiKeys(organizer, eventId))![0].lastUsedAt).toBeNull();
    await authenticateApiKey(key);
    expect(
      (await listApiKeys(organizer, eventId))![0].lastUsedAt,
    ).toBeInstanceOf(Date);
  });
});

describe("GET /events/:slug", () => {
  it("returns public details and availability without a key", async () => {
    const { eventId } = await setup(2);
    await createRsvp(eventId, await makeUser("ada"));
    const res = await getEvent(req("/events/my-event"), EVENT);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const { event } = await res.json();
    expect(event).toMatchObject({
      slug: "my-event",
      title: "My Event",
      kind: "ysws",
      organizer: "Club",
      capacity: 2,
      questions: [],
      availability: {
        status: "open",
        confirmed_count: 1,
        waitlisted_count: 0,
        spots_left: 1,
      },
    });
    expect(event.id).toBeUndefined();
    expect(event.logo_url).toBeNull();

    await getPool().query(
      "UPDATE events SET logo_key = 'logos/' || id || '/ab12cd34ef56ab78.png'",
    );
    const withLogo = await (
      await getEvent(req("/events/my-event"), EVENT)
    ).json();
    expect(withLogo.event.logo_url).toMatch(
      /^https:\/\/[^/]+\/my-event\/logo\/ab12cd34ef56ab78\.png$/,
    );
    expect(JSON.stringify(withLogo)).not.toContain("logos/");
    expect(Date.parse(event.starts_at)).not.toBeNaN();
  });

  it("reports full, cancelled and closed events", async () => {
    const { eventId } = await setup(1);
    await createRsvp(eventId, await makeUser("ada"));
    const status = async () =>
      (await (await getEvent(req("/events/my-event"), EVENT)).json()).event
        .availability.status;
    expect(await status()).toBe("full");
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect(await status()).toBe("cancelled");
    await getPool().query(
      "UPDATE events SET cancelled_at = NULL, starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'",
    );
    expect(await status()).toBe("closed");
  });

  it("reports when RSVPs open and close", async () => {
    await setup();
    await getPool().query(
      "UPDATE events SET rsvps_open_at = '2100-01-01T00:00:00Z', rsvps_close_at = '2100-02-01T00:00:00Z'",
    );
    const { event } = await (
      await getEvent(req("/events/my-event"), EVENT)
    ).json();
    expect(event.availability.status).toBe("not_open");
    expect(event.rsvps_open_at).toBe("2100-01-01T00:00:00.000Z");
    expect(event.rsvps_close_at).toBe("2100-02-01T00:00:00.000Z");
  });

  it("reports a started YSWS with no end date as open", async () => {
    await setup();
    await getPool().query(
      "UPDATE events SET starts_at = now() - interval '1 day', ends_at = NULL",
    );
    const response = await getEvent(req("/events/my-event"), EVENT);
    expect((await response.json()).event.availability.status).toBe("open");
  });

  it("404s for an unknown or invalid slug", async () => {
    await setup();
    for (const slug of ["nope-nope", "NOT A SLUG", "api"]) {
      const res = await getEvent(req("/events/x"), params({ slug }));
      expect(res.status).toBe(404);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect((await res.json()).error.code).toBe("not_found");
    }
  });

  it("rate limits by IP", async () => {
    await setup();
    await getPool().query(
      `INSERT INTO rate_limits (key, window_start, count)
       SELECT 'api:ip:unknown', to_timestamp(floor(extract(epoch FROM now()) / 60) * 60 + d * 60), $1
       FROM generate_series(-1, 1) AS d`,
      [IP_LIMIT_PER_MINUTE],
    );
    const res = await getEvent(req("/events/my-event"), EVENT);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect((await res.json()).error.code).toBe("rate_limited");
  });

  it("says there is an online link without giving it away", async () => {
    await setup();
    const read = async () => {
      const response = await getEvent(req("/events/my-event"), EVENT);
      return response.text();
    };
    expect(JSON.parse(await read()).event).toMatchObject({
      online_url: null,
      has_online_url: false,
    });

    await getPool().query(
      "UPDATE events SET online_url = 'https://meet.example.com/secret'",
    );
    const body = await read();
    expect(body).not.toContain("meet.example.com");
    expect(JSON.parse(body).event).toMatchObject({
      online_url: null,
      has_online_url: true,
    });
  });
});

describe("authentication", () => {
  it("401s without a key, with a bad key, and with a revoked key", async () => {
    const { organizer, eventId, key } = await setup();
    const attempt = async (k?: string) =>
      listRsvps(req("/events/my-event/rsvps", { key: k }), EVENT);

    expect((await attempt()).status).toBe(401);
    expect((await attempt("rsvp_" + "x".repeat(43))).status).toBe(401);
    expect((await attempt(key)).status).toBe(200);

    const [listed] = (await listApiKeys(organizer, eventId))!;
    await revokeApiKey(organizer, eventId, listed.id);
    const res = await attempt(key);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
  });

  it("403s when the key belongs to a different event", async () => {
    const { orgId, eventId, key } = await setup();
    const otherId = await makeEvent(orgId, "other-event");
    await createRsvp(otherId, await makeUser("ada"));
    const other = params({ slug: "other-event" });

    const list = await listRsvps(
      req("/events/other-event/rsvps", { key }),
      other,
    );
    expect(list.status).toBe(403);
    expect(await list.json()).not.toHaveProperty("rsvps");

    const { rows } = await getPool().query("SELECT id FROM rsvps");
    const cancel = await deleteRsvp(
      req("/x", { key, method: "DELETE" }),
      params({ slug: "other-event", id: String(rows[0].id) }),
    );
    expect(cancel.status).toBe(403);
    // And an id from another event can't be reached through the key's own event.
    const cross = await deleteRsvp(
      req("/x", { key, method: "DELETE" }),
      params({ slug: "my-event", id: String(rows[0].id) }),
    );
    expect(cross.status).toBe(404);
    const after = await getPool().query("SELECT status FROM rsvps");
    expect(after.rows[0].status).toBe("confirmed");
    expect(eventId).not.toBe(otherId);
  });
});

describe("GET /events/:slug/rsvps", () => {
  async function seed() {
    const ctx = await setup(2);
    for (const name of ["a", "b", "c", "d", "e"]) {
      await createRsvp(ctx.eventId, await makeUser(name));
    }
    return ctx;
  }

  it("lists attendees oldest first", async () => {
    const { key } = await seed();
    const res = await listRsvps(req("/events/my-event/rsvps", { key }), EVENT);
    const body = await res.json();
    expect(
      body.rsvps.map((r: { attendee: { name: string } }) => r.attendee.name),
    ).toEqual(["a", "b", "c", "d", "e"]);
    expect(body.rsvps[0]).toMatchObject({
      status: "confirmed",
      attendee: { name: "a", email: "a@example.com", slack_id: null },
    });
    expect(body.next_cursor).toBeNull();
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("pages with limit and cursor without gaps or repeats", async () => {
    const { key } = await seed();
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = cursor ? `&cursor=${cursor}` : "";
      const res = await listRsvps(
        req(`/events/my-event/rsvps?limit=2${query}`, { key }),
        EVENT,
      );
      const body = await res.json();
      expect(body.rsvps.length).toBeLessThanOrEqual(2);
      seen.push(
        ...body.rsvps.map(
          (r: { attendee: { name: string } }) => r.attendee.name,
        ),
      );
      cursor = body.next_cursor;
      pages++;
    } while (cursor && pages < 10);
    expect(seen).toEqual(["a", "b", "c", "d", "e"]);
    expect(pages).toBe(3);
  });

  it("filters by status", async () => {
    const { key } = await seed();
    const res = await listRsvps(
      req("/events/my-event/rsvps?status=waitlisted", { key }),
      EVENT,
    );
    const body = await res.json();
    expect(
      body.rsvps.map((r: { attendee: { name: string } }) => r.attendee.name),
    ).toEqual(["c", "d", "e"]);
  });

  it("400s on bad parameters", async () => {
    const { key } = await seed();
    for (const query of [
      "status=maybe",
      "limit=0",
      "limit=101",
      "limit=abc",
      "cursor=-1",
      "cursor=1;drop",
    ]) {
      const res = await listRsvps(
        req(`/events/my-event/rsvps?${query}`, { key }),
        EVENT,
      );
      expect(res.status, query).toBe(400);
      expect((await res.json()).error.code).toBe("invalid_request");
    }
  });
});

describe("POST /events/:slug/rsvps", () => {
  const post = (key: string, body: unknown) =>
    postRsvp(
      req("/events/my-event/rsvps", { key, method: "POST", body }),
      EVENT,
    );

  it("RSVPs the person Hack Club Auth says owns the token", async () => {
    const { key } = await setup();
    const ada = await makeUser("ada");
    stubHca({ "tok-ada": { sub: "ident!ada", email: "ada@example.com" } });

    const res = await post(key, { hca_access_token: "tok-ada" });
    expect(res.status).toBe(200);
    const { rsvp } = await res.json();
    expect(rsvp).toMatchObject({
      status: "confirmed",
      attendee: { email: "ada@example.com" },
    });
    const { rows } = await getPool().query("SELECT id, user_id FROM rsvps");
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].user_id)).toBe(ada);
    expect(Number(rows[0].id)).toBe(rsvp.id);
  });

  it("is safe to retry: the same RSVP comes back", async () => {
    const { key } = await setup();
    stubHca({ t: { sub: "ident!new", email: "new@example.com" } });
    const first = await (await post(key, { hca_access_token: "t" })).json();
    const second = await (await post(key, { hca_access_token: "t" })).json();
    expect(second.rsvp.id).toBe(first.rsvp.id);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM rsvps",
    );
    expect(rows[0].n).toBe(1);
  });

  it("creates the user on first contact and waitlists past capacity", async () => {
    const { key, eventId } = await setup(1);
    await createRsvp(eventId, await makeUser("first"));
    stubHca({
      t: {
        sub: "ident!new",
        email: "new@example.com",
        name: "New",
        slack_id: "U9",
      },
    });
    const { rsvp } = await (await post(key, { hca_access_token: "t" })).json();
    expect(rsvp).toMatchObject({
      status: "waitlisted",
      attendee: { name: "New", email: "new@example.com", slack_id: "U9" },
    });
  });

  it("doesn't overwrite a known user's profile from a narrower token", async () => {
    const { key } = await setup();
    const ada = await makeUser("ada");
    await getPool().query("UPDATE users SET slack_id = 'U1' WHERE id = $1", [
      ada,
    ]);
    stubHca({ t: { sub: "ident!ada" } });
    expect((await post(key, { hca_access_token: "t" })).status).toBe(200);
    const { rows } = await getPool().query(
      "SELECT email, name, slack_id FROM users WHERE id = $1",
      [ada],
    );
    expect(rows[0]).toEqual({
      email: "ada@example.com",
      name: "ada",
      slack_id: "U1",
    });
  });

  it("ignores any identity the caller claims in the body", async () => {
    const { key } = await setup();
    const victim = await makeUser("victim");
    const res = await post(key, {
      user_id: victim,
      email: "victim@example.com",
      hca_id: "ident!victim",
    });
    expect(res.status).toBe(400);
    stubHca({});
    const bad = await post(key, {
      hca_access_token: "forged",
      user_id: victim,
    });
    expect(bad.status).toBe(401);
    expect((await bad.json()).error.code).toBe("invalid_attendee_token");
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM rsvps",
    );
    expect(rows[0].n).toBe(0);
  });

  it("422s when a new user's token has no email", async () => {
    const { key } = await setup();
    stubHca({ t: { sub: "ident!new" } });
    const res = await post(key, { hca_access_token: "t" });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("attendee_email_missing");
  });

  it("503s when Hack Club Auth is down, without creating anything", async () => {
    const { key } = await setup();
    stubHca({ t: 503 });
    const res = await post(key, { hca_access_token: "t" });
    // Not 502: Cloudflare would replace that with its own error page.
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("auth_unavailable");
  });

  it("keeps the eligibility requirement", async () => {
    const { key } = await setup();
    await getPool().query("UPDATE events SET requires_verification = true");
    stubHca({
      no: { sub: "ident!no", email: "no@example.com", ysws_eligible: false },
      yes: { sub: "ident!yes", email: "yes@example.com", ysws_eligible: true },
    });
    const refused = await post(key, { hca_access_token: "no" });
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("not_eligible");
    expect((await post(key, { hca_access_token: "yes" })).status).toBe(200);
  });

  it("refuses organizers, cancelled events and ended events", async () => {
    const { key } = await setup();
    stubHca({
      org: { sub: "ident!organizer" },
      t: { sub: "ident!new", email: "new@example.com" },
    });
    const own = await post(key, { hca_access_token: "org" });
    expect([own.status, (await own.json()).error.code]).toEqual([
      403,
      "own_event",
    ]);

    await getPool().query("UPDATE events SET cancelled_at = now()");
    const cancelled = await post(key, { hca_access_token: "t" });
    expect([cancelled.status, (await cancelled.json()).error.code]).toEqual([
      409,
      "event_cancelled",
    ]);

    await getPool().query(
      "UPDATE events SET cancelled_at = NULL, starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'",
    );
    const closed = await post(key, { hca_access_token: "t" });
    expect([closed.status, (await closed.json()).error.code]).toEqual([
      409,
      "rsvps_closed",
    ]);

    await getPool().query(
      "UPDATE events SET ends_at = NULL, rsvps_open_at = now() + interval '1 day'",
    );
    const early = await post(key, { hca_access_token: "t" });
    expect([early.status, (await early.json()).error.code]).toEqual([
      409,
      "rsvps_not_open",
    ]);
  });

  it("validates and saves answers, and returns them", async () => {
    const { key } = await setup();
    await getPool().query(`UPDATE events SET questions = $1::jsonb`, [
      JSON.stringify([
        { id: "gh", label: "GitHub", type: "text", required: true },
        { id: "ok", label: "Rules", type: "checkbox", required: true },
        { id: "sz", label: "Shirt", type: "select", options: ["S", "M"] },
      ]),
    ]);
    stubHca({ t: { sub: "ident!ada", email: "ada@example.com" } });

    const missing = await post(key, { hca_access_token: "t" });
    expect(missing.status).toBe(422);
    const { error } = await missing.json();
    expect(error.code).toBe("invalid_answers");
    expect(Object.keys(error.fields).sort()).toEqual(["gh", "ok"]);

    const bad = await post(key, { hca_access_token: "t", answers: { gh: 5 } });
    expect(bad.status).toBe(400);

    const res = await post(key, {
      hca_access_token: "t",
      answers: { gh: " ada ", ok: true, sz: "M", junk: "x" },
    });
    expect(res.status).toBe(200);
    const { rsvp } = await res.json();
    expect(rsvp.answers).toEqual({ gh: "ada", ok: true, sz: "M" });

    const listed = await listRsvps(
      req("/events/my-event/rsvps", { key }),
      EVENT,
    );
    expect((await listed.json()).rsvps[0].answers).toEqual(rsvp.answers);
  });

  it("400s on a missing token or a body that isn't JSON", async () => {
    const { key } = await setup();
    for (const body of ["not json", {}, { hca_access_token: 5 }, [], null]) {
      const res = await post(key, body);
      expect(res.status).toBe(400);
    }
  });

  it("needs a key", async () => {
    await setup();
    stubHca({ t: { sub: "ident!new", email: "new@example.com" } });
    const res = await postRsvp(
      req("/events/my-event/rsvps", {
        method: "POST",
        body: { hca_access_token: "t" },
      }),
      EVENT,
    );
    expect(res.status).toBe(401);
  });
});

describe("sub-events", () => {
  const SUB = params({ slug: "my-event.kickoff" });

  // A published sub-event "kickoff" under setup()'s event.
  async function setupSub(opts: { published?: boolean } = {}) {
    const base = await setup();
    const { rows } = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind, capacity)
       VALUES (CASE WHEN $3 THEN now() END, $1, $2, 'kickoff', 'Kickoff call',
               now() + interval '3 days', 'ysws', 5)
       RETURNING id`,
      [base.orgId, base.eventId, opts.published ?? true],
    );
    return { ...base, subId: Number(rows[0].id) };
  }

  it("lists a program's published sub-events with the key to use", async () => {
    await setupSub();
    const { event } = await (
      await getEvent(req("/events/my-event"), EVENT)
    ).json();
    expect(event.parent).toBeNull();
    expect(event.sub_events).toEqual([
      {
        key: "my-event.kickoff",
        slug: "kickoff",
        title: "Kickoff call",
        starts_at: expect.any(String),
        ends_at: null,
        cancelled: false,
        url: expect.stringMatching(/\/my-event\/kickoff$/),
      },
    ]);
  });

  it("leaves draft sub-events out, and 404s for them", async () => {
    await setupSub({ published: false });
    const { event } = await (
      await getEvent(req("/events/my-event"), EVENT)
    ).json();
    expect(event.sub_events).toEqual([]);
    const res = await getEvent(req("/events/my-event.kickoff"), SUB);
    expect(res.status).toBe(404);
  });

  it("reads a sub-event by its key, without a key", async () => {
    await setupSub();
    const res = await getEvent(req("/events/my-event.kickoff"), SUB);
    expect(res.status).toBe(200);
    const { event } = await res.json();
    expect(event).toMatchObject({
      slug: "kickoff",
      parent: "my-event",
      title: "Kickoff call",
      capacity: 5,
      logo_url: null,
      sub_events: [],
    });
    expect(event.url).toMatch(/\/my-event\/kickoff$/);

    // It shows its program's logo, served from the program's address.
    await getPool().query(
      "UPDATE events SET logo_key = 'logos/' || id || '/ab12cd34ef56ab78.png' WHERE parent_id IS NULL",
    );
    const withLogo = await (
      await getEvent(req("/events/my-event.kickoff"), SUB)
    ).json();
    expect(withLogo.event.logo_url).toMatch(
      /^https:\/\/[^/]+\/my-event\/logo\/ab12cd34ef56ab78\.png$/,
    );
    for (const slug of ["my-event.nope", "my-event.settings", "kickoff"]) {
      const missing = await getEvent(req(`/events/${slug}`), params({ slug }));
      expect(missing.status).toBe(404);
    }
  });

  it("lets the program's key list and cancel a sub-event's RSVPs", async () => {
    const { subId, key } = await setupSub();
    const ada = await makeUser("ada");
    await createRsvp(subId, ada);
    const list = await listRsvps(
      req("/events/my-event.kickoff/rsvps", { key }),
      SUB,
    );
    expect(list.status).toBe(200);
    const { rsvps } = await list.json();
    expect(rsvps).toHaveLength(1);
    // The program's own list stays separate.
    const own = await listRsvps(req("/events/my-event/rsvps", { key }), EVENT);
    expect((await own.json()).rsvps).toEqual([]);

    const gone = await deleteRsvp(
      req(`/events/my-event.kickoff/rsvps/${rsvps[0].id}`, {
        key,
        method: "DELETE",
      }),
      params({ slug: "my-event.kickoff", id: String(rsvps[0].id) }),
    );
    expect(gone.status).toBe(200);
    expect((await gone.json()).rsvp.status).toBe("cancelled");
    // An RSVP id from the sub-event doesn't open on the program.
    const wrong = await getRsvp(
      req(`/events/my-event/rsvps/${rsvps[0].id}`, { key }),
      params({ slug: "my-event", id: String(rsvps[0].id) }),
    );
    expect(wrong.status).toBe(404);
  });

  it("refuses a key from another event, and needs a key at all", async () => {
    const { organizer, orgId } = await setupSub();
    const otherId = await makeEvent(orgId, "other-event");
    const other = await createApiKey(organizer, otherId, "Other");
    if (!other.ok) throw new Error("could not create key");
    const wrong = await listRsvps(
      req("/events/my-event.kickoff/rsvps", { key: other.key }),
      SUB,
    );
    expect(wrong.status).toBe(403);
    const none = await listRsvps(req("/events/my-event.kickoff/rsvps"), SUB);
    expect(none.status).toBe(401);
  });

  it("doesn't let a sub-event's key reach its program or siblings", async () => {
    // No dashboard path makes such a key, but the check must not rely on that.
    const { orgId, eventId, subId } = await setupSub();
    await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, kind)
       VALUES (now(), $1, $2, 'workshop', 'Workshop', 'ysws')`,
      [orgId, eventId],
    );
    const { rows } = await getPool().query(
      "SELECT user_id FROM org_members WHERE org_id = $1",
      [orgId],
    );
    const made = await createApiKey(Number(rows[0].user_id), subId, "Sub");
    if (!made.ok) throw new Error("could not create key");
    for (const slug of ["my-event", "my-event.workshop"]) {
      const res = await listRsvps(
        req(`/events/${slug}/rsvps`, { key: made.key }),
        params({ slug }),
      );
      expect(res.status).toBe(403);
    }
  });
});

describe("GET and DELETE /events/:slug/rsvps/:id", () => {
  it("reads one RSVP", async () => {
    const { key, eventId } = await setup();
    const made = await createRsvp(eventId, await makeUser("ada"));
    const id = "id" in made ? made.id : -1;
    const res = await getRsvp(
      req("/x", { key }),
      params({ slug: "my-event", id: String(id) }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).rsvp).toMatchObject({ id, status: "confirmed" });
  });

  it("cancels, promotes the waitlist, and can be repeated", async () => {
    const { key, eventId } = await setup(1);
    const first = await createRsvp(eventId, await makeUser("a"));
    const second = await createRsvp(eventId, await makeUser("b"));
    const firstId = "id" in first ? first.id : -1;
    const secondId = "id" in second ? second.id : -1;
    const cancel = () =>
      deleteRsvp(
        req("/x", { key, method: "DELETE" }),
        params({ slug: "my-event", id: String(firstId) }),
      );

    const res = await cancel();
    expect(res.status).toBe(200);
    expect((await res.json()).rsvp).toMatchObject({
      id: firstId,
      status: "cancelled",
    });
    const { rows } = await getPool().query(
      "SELECT status FROM rsvps WHERE id = $1",
      [secondId],
    );
    expect(rows[0].status).toBe("confirmed");

    const again = await cancel();
    expect(again.status).toBe(200);
    expect((await again.json()).rsvp.status).toBe("cancelled");
  });

  it("404s for ids that don't exist or aren't ids", async () => {
    const { key } = await setup();
    for (const id of ["999999", "0", "abc", "1e3", "-4"]) {
      for (const handler of [getRsvp, deleteRsvp]) {
        const res = await handler(
          req("/x", { key, method: handler === getRsvp ? "GET" : "DELETE" }),
          params({ slug: "my-event", id }),
        );
        expect(res.status, id).toBe(404);
      }
    }
  });
});

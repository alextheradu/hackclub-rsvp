import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as mcp } from "@/app/api/mcp/route";
import { POST as publish } from "@/app/api/v1/events/[slug]/publish/route";
import {
  GET as getEvent,
  PATCH as patchEvent,
} from "@/app/api/v1/events/[slug]/route";
import { DELETE as deleteRsvp } from "@/app/api/v1/events/[slug]/rsvps/[id]/route";
import { GET as listRsvps } from "@/app/api/v1/events/[slug]/rsvps/route";
import {
  GET as listEvents,
  POST as postEvent,
} from "@/app/api/v1/events/route";
import { GET as siteFeed } from "@/app/api/v1/feed.xml/route";
import { openApiDocument } from "@/lib/api/openapi";
import {
  authenticateApiKey,
  createAccountKey,
  listAccountKeys,
  MAX_KEYS_PER_ACCOUNT,
  revokeAccountKey,
} from "@/lib/api-keys";
import { closePool, getPool } from "@/lib/db";
import { hit } from "@/lib/ratelimit";
import { createRsvp } from "@/lib/rsvps";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";
import { makeEventKey } from "./helpers/event-key";

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});
beforeEach(resetDb);
afterAll(closePool);

async function insert(text: string, values: unknown[]) {
  const { rows } = await getPool().query(`${text} RETURNING id`, values);
  return Number(rows[0].id);
}

const makeUser = (name: string) =>
  insert("INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3)", [
    `ident!${name}`,
    `${name}@example.com`,
    name,
  ]);

async function makeOrg(userId: number, slug: string, role = "owner") {
  const id = await insert("INSERT INTO orgs (name, slug) VALUES ($1, $1)", [
    slug,
  ]);
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, $3)",
    [id, userId, role],
  );
  return id;
}

const makeEvent = (orgId: number, slug: string, published = true) =>
  insert(
    `INSERT INTO events (org_id, slug, title, kind, starts_at, published_at)
     VALUES ($1, $2, $2, 'ysws', now() + interval '7 days', CASE WHEN $3 THEN now() END)`,
    [orgId, slug, published],
  );

async function makeKey(userId: number, readOnly = false) {
  const made = await createAccountKey(userId, "Test", { readOnly });
  if (!made.ok) throw new Error("could not create key");
  return made;
}

// Ada runs "mine"; Eve runs "theirs" and a draft.
async function setup() {
  const ada = await makeUser("ada");
  const eve = await makeUser("eve");
  const adaOrg = await makeOrg(ada, "ada-club");
  const eveOrg = await makeOrg(eve, "eve-club");
  const mine = await makeEvent(adaOrg, "mine");
  const theirs = await makeEvent(eveOrg, "theirs");
  await makeEvent(eveOrg, "their-draft", false);
  const { key } = await makeKey(ada);
  const { key: readKey } = await makeKey(ada, true);
  return { ada, eve, adaOrg, eveOrg, mine, theirs, key, readKey };
}

function req(key: string | null, method = "GET", body?: unknown) {
  return new Request("https://hackclub.rsvp/api/v1/x", {
    method,
    headers: key ? { authorization: `Bearer ${key}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const at = (slug: string) => ({ params: Promise.resolve({ slug }) });

async function read(pending: Response | Promise<Response>) {
  const res = await pending;
  return { status: res.status, body: await res.json() };
}

describe("account keys", () => {
  it("act as their owner, and stop when revoked or the owner is banned", async () => {
    const { ada, eve, key } = await setup();
    expect(await authenticateApiKey(key)).toMatchObject({
      eventId: null,
      readOnly: false,
      user: { id: ada, email: "ada@example.com" },
    });
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      ada,
    ]);
    expect(await authenticateApiKey(key)).toBeNull();
    await getPool().query("UPDATE users SET banned_at = NULL");

    const [listed] = await listAccountKeys(ada);
    expect(await revokeAccountKey(eve, listed.id)).toBe(false);
    expect(await revokeAccountKey(ada, listed.id)).toBe(true);
    expect(await authenticateApiKey(key)).toBeNull();
  });

  it("need a name and have a limit", async () => {
    const ada = await makeUser("ada");
    const make = (name: string) =>
      createAccountKey(ada, name, { readOnly: true });
    expect(await make("  ")).toEqual({ ok: false, reason: "name" });
    const all = await Promise.all(
      Array.from({ length: MAX_KEYS_PER_ACCOUNT + 1 }, () => make("k")),
    );
    expect(all.filter(({ ok }) => ok)).toHaveLength(MAX_KEYS_PER_ACCOUNT);
  });

  it("only reach events their owner manages right now", async () => {
    const { ada, theirs, key } = await setup();
    const status = async (slug: string) =>
      (await listRsvps(req(key), at(slug))).status;
    expect(await status("mine")).toBe(200);
    expect(await status("theirs")).toBe(403);
    // Looks like no event at all, so a draft's name doesn't leak.
    expect(await status("their-draft")).toBe(404);
    expect(await status("nothing")).toBe(404);

    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2)",
      [theirs, ada],
    );
    expect(await status("theirs")).toBe(200);
    await getPool().query("DELETE FROM event_organizers");
    expect(await status("theirs")).toBe(403);
  });

  it("can't change anything when they only read", async () => {
    const { ada, eve, mine, readKey } = await setup();
    await createRsvp(mine, eve);
    const { rows } = await getPool().query("SELECT id FROM rsvps");
    const id = String(rows[0].id);
    for (const res of [
      await postEvent(req(readKey, "POST", { title: "No", kind: "ysws" })),
      await patchEvent(req(readKey, "PATCH", { title: "No" }), at("mine")),
      await publish(req(readKey, "POST"), at("mine")),
      await deleteRsvp(req(readKey, "DELETE"), {
        params: Promise.resolve({ slug: "mine", id }),
      }),
    ]) {
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe("read_only_key");
    }
    const { body } = await read(listRsvps(req(readKey), at("mine")));
    expect(body.rsvps[0].status).toBe("confirmed");
    expect(ada).not.toBe(eve);
  });
});

describe("GET /events", () => {
  it("lists only your events, in the documented shape", async () => {
    const { ada, eveOrg, adaOrg, key } = await setup();
    await makeEvent(adaOrg, "my-draft", false);
    // A site admin who joined an org doesn't get its events here.
    await getPool().query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'admin')",
      [eveOrg, ada],
    );
    const { status, body } = await read(listEvents(req(key)));
    expect(status).toBe(200);
    expect(
      body.events.map((e: { key: string; published: boolean }) => [
        e.key,
        e.published,
      ]),
    ).toEqual([
      ["mine", true],
      ["my-draft", false],
    ]);
    expect(Object.keys(body.events[0]).sort()).toEqual(
      Object.keys(
        openApiDocument.components.schemas.EventSummary.properties,
      ).sort(),
    );
  });

  it("refuses a key made for one event", async () => {
    const { ada, mine } = await setup();
    const { key } = await makeEventKey(mine, ada);
    expect((await listEvents(req(key))).status).toBe(403);
    expect((await postEvent(req(key, "POST", {}))).status).toBe(403);
    expect((await patchEvent(req(key, "PATCH", {}), at("mine"))).status).toBe(
      403,
    );
    expect((await listRsvps(req(key), at("mine"))).status).toBe(200);
  });
});

describe("creating, editing and publishing", () => {
  it("makes a draft, edits it and publishes it", async () => {
    const { key } = await setup();
    const made = await read(
      postEvent(
        req(key, "POST", {
          title: "Winter Hack Night",
          kind: "irl",
          starts_at: "2027-01-15T18:00:00-05:00",
          rsvps_close_at: "2027-01-14T12:00:00-05:00",
          timezone: "America/New_York",
          location: "Burlington, VT",
          capacity: 40,
          requires_verification: true,
        }),
      ),
    );
    expect(made.status).toBe(201);
    expect(made.body.event).toMatchObject({
      slug: "winter-hack-night",
      published: false,
      organizer: "ada-club",
      starts_at: "2027-01-15T23:00:00.000Z",
      rsvps_close_at: "2027-01-14T17:00:00.000Z",
      location: "Burlington, VT",
      capacity: 40,
      requires_verification: true,
    });

    const slug = at("winter-hack-night");
    expect((await getEvent(req(null), slug)).status).toBe(404);
    expect((await getEvent(req(key), slug)).status).toBe(200);

    // Only what was sent changes, and a new timezone doesn't move the start.
    const edited = await read(
      patchEvent(
        req(key, "PATCH", { capacity: null, timezone: "Europe/Paris" }),
        slug,
      ),
    );
    expect(edited.body.event).toMatchObject({
      title: "Winter Hack Night",
      capacity: null,
      timezone: "Europe/Paris",
      starts_at: "2027-01-15T23:00:00.000Z",
      rsvps_close_at: "2027-01-14T17:00:00.000Z",
      location: "Burlington, VT",
      requires_verification: true,
    });

    for (let i = 0; i < 2; i++) {
      const out = await read(publish(req(key, "POST"), slug));
      expect(out.status).toBe(200);
      expect(out.body.event.published).toBe(true);
    }
    expect((await getEvent(req(null), slug)).status).toBe(200);
  });

  it("keeps the settings the API has no field for", async () => {
    const { mine, key } = await setup();
    const settings = async () =>
      (
        await getPool().query(
          `SELECT listed, feedback_enabled, subs_require_parent, slack_channel_id
           FROM events WHERE id = $1`,
          [mine],
        )
      ).rows[0];
    await getPool().query(
      `UPDATE events SET listed = true, feedback_enabled = true,
         subs_require_parent = true, slack_channel_id = 'C0EVENT01'
       WHERE id = $1`,
      [mine],
    );
    const before = await settings();
    const res = await patchEvent(
      req(key, "PATCH", { title: "New" }),
      at("mine"),
    );
    expect((await res.json()).event.title).toBe("New");
    expect(await settings()).toEqual(before);
  });

  it("says which field is wrong", async () => {
    const { key } = await setup();
    const base = { title: "T", kind: "ysws" };
    for (const [body, field] of [
      [{ kind: "ysws" }, "title"],
      [{ title: "T" }, "kind"],
      [{ title: "T", kind: "irl" }, "starts_at"],
      [{ ...base, starts_at: "2027-01-15T18:00" }, "starts_at"],
      [{ ...base, starts_at: "2027-13-45T18:00:00Z" }, "starts_at"],
      [{ ...base, starts_at: "2027-02-30T18:00:00Z" }, "starts_at"],
      [{ ...base, timezone: "Mars" }, "timezone"],
      [{ ...base, timezone: null }, "timezone"],
      [{ ...base, capacity: "40" }, "capacity"],
      [{ ...base, capacity: 0 }, "capacity"],
      [{ ...base, location: "Here" }, "location"],
      [{ ...base, slug: "mine" }, "slug"],
      [{ ...base, slug: "docs" }, "slug"],
      [{ ...base, organizer: "eve-club" }, "organizer"],
      [{ ...base, colour: "red" }, "colour"],
      [
        // 1:30 happens twice that night; this is the second one.
        {
          ...base,
          timezone: "America/New_York",
          starts_at: "2027-11-07T06:30:00Z",
        },
        "starts_at",
      ],
    ] as const) {
      await getPool().query("DELETE FROM rate_limits");
      const out = await read(postEvent(req(key, "POST", body)));
      expect(out.status, JSON.stringify(body)).toBe(422);
      expect(out.body.error, JSON.stringify(body)).toMatchObject({
        code: "invalid_event",
        field,
      });
    }
    const { rows } = await getPool().query("SELECT count(*)::int FROM events");
    expect(rows[0].count).toBe(3);
  });

  it("saves every field at once, so no draft is left half-made", async () => {
    const { ada, key } = await setup();
    // Out of edits for this minute, which creating must not depend on.
    for (let i = 0; i < 30; i++) await hit(`update-event:user:${ada}`, 30, 60);
    const made = await read(
      postEvent(
        req(key, "POST", {
          title: "All at once",
          kind: "ysws",
          rsvps_open_at: "2027-01-10T12:00:00Z",
          rsvps_close_at: "2027-01-14T12:00:00Z",
          requires_verification: true,
        }),
      ),
    );
    expect(made.status).toBe(201);
    expect(made.body.event).toMatchObject({
      rsvps_open_at: "2027-01-10T12:00:00.000Z",
      rsvps_close_at: "2027-01-14T12:00:00.000Z",
      requires_verification: true,
    });
  });

  it("says how long the hourly limit on creating lasts", async () => {
    const { ada, key } = await setup();
    for (let i = 0; i < 10; i++)
      await hit(`create-event:user:${ada}`, 10, 3600);
    const res = await postEvent(
      req(key, "POST", { title: "Eleventh", kind: "ysws" }),
    );
    expect(res.status).toBe(429);
    const wait = Number(res.headers.get("retry-after"));
    const left = 3600 - (Math.floor(Date.now() / 1000) % 3600);
    expect(Math.abs(wait - left)).toBeLessThanOrEqual(5);
  });

  it("never moves an event when its timezone changes", async () => {
    const { key } = await setup();
    // 1:30 happens twice in New York that night; this is the second one.
    const starts_at = "2027-11-07T06:30:00.000Z";
    await postEvent(req(key, "POST", { title: "Late", kind: "irl", starts_at }));
    const patch = (body: object) =>
      read(patchEvent(req(key, "PATCH", body), at("late")));

    const refused = await patch({ timezone: "America/New_York" });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ field: "timezone" });
    expect(refused.body.error.message).toContain("starts_at");
    const { body } = await read(getEvent(req(key), at("late")));
    expect(body.event).toMatchObject({ starts_at, timezone: "UTC" });

    // Fine once the start moves out of that hour too.
    const moved = await patch({
      timezone: "America/New_York",
      starts_at: "2027-11-07T07:30:00Z",
    });
    expect(moved.body.event).toMatchObject({
      starts_at: "2027-11-07T07:30:00.000Z",
      timezone: "America/New_York",
    });

    // Read as UTC, this would land five hours off.
    const cleared = await patch({
      timezone: null,
      starts_at: "2027-12-01T18:00:00-05:00",
    });
    expect(cleared.status).toBe(422);
    expect(cleared.body.error.field).toBe("timezone");
  });

  it("doesn't show draft sub-events to a key made for one event", async () => {
    const { ada, adaOrg, mine, key } = await setup();
    const draft = await makeEvent(adaOrg, "hidden", false);
    await getPool().query("UPDATE events SET parent_id = $1 WHERE id = $2", [
      mine,
      draft,
    ]);
    const subs = async (k: string) =>
      (await read(publish(req(k, "POST"), at("mine")))).body.event.sub_events;
    expect(await subs(key)).toHaveLength(1);
    expect(await subs((await makeEventKey(mine, ada)).key)).toEqual([]);
  });

  it("asks which organization when there are several", async () => {
    const { ada, key } = await setup();
    await makeOrg(ada, "second-club");
    const body = { title: "New one", kind: "ysws" };
    const asked = await read(postEvent(req(key, "POST", body)));
    expect(asked.body.error.message).toContain("second-club");
    const made = await read(
      postEvent(req(key, "POST", { ...body, organizer: "second-club" })),
    );
    expect(made.body.event.organizer).toBe("second-club");
  });

  it("won't add to, edit or publish someone else's event", async () => {
    const { key } = await setup();
    const sub = { title: "Sneaky", kind: "irl", parent: "theirs" };
    const made = await read(
      postEvent(
        req(key, "POST", { ...sub, starts_at: "2027-01-15T18:00:00Z" }),
      ),
    );
    expect(made.status).toBe(422);
    expect(
      (await patchEvent(req(key, "PATCH", { title: "X" }), at("theirs")))
        .status,
    ).toBe(403);
    expect((await publish(req(key, "POST"), at("their-draft"))).status).toBe(
      404,
    );
  });
});

describe("GET /feed.xml", () => {
  it("covers the public list, without a key, and nothing left off it", async () => {
    const { ada, eve, adaOrg, mine, theirs } = await setup();
    const draft = await makeEvent(adaOrg, "secret", false);
    const sub = await makeEvent(adaOrg, "secret-sub");
    await getPool().query("UPDATE events SET parent_id = $1 WHERE id = $2", [
      draft,
      sub,
    ]);
    const unlisted = await makeEvent(adaOrg, "secret-unlisted");
    await getPool().query("UPDATE events SET listed = true WHERE id <> $1", [
      unlisted,
    ]);
    await createRsvp(mine, eve);
    await createRsvp(theirs, ada);
    await createRsvp(unlisted, eve);
    await getPool().query(
      "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $3, 'confirmed'), ($2, $3, 'confirmed')",
      [draft, sub, eve],
    );
    const res = await siteFeed(req(null));
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(
      [...xml.matchAll(/<item>\s*<title>(.*?)<\/title>/g)].map((m) => m[1]),
    ).toEqual(["Someone registered for theirs", "Someone registered for mine"]);
    expect(xml).not.toContain("secret");
  });
});

describe("the MCP server", () => {
  const send = async (key: string | null, method: string, params?: object) =>
    read(mcp(req(key, "POST", { jsonrpc: "2.0", id: 1, method, params })));
  const call = async (key: string, name: string, args: object = {}) => {
    const { body } = await send(key, "tools/call", { name, arguments: args });
    return {
      failed: body.result.isError as boolean,
      text: body.result.content[0].text as string,
    };
  };
  const names = async (key: string) =>
    (await send(key, "tools/list")).body.result.tools.map(
      (tool: { name: string }) => tool.name,
    );

  it("connects with a key and not without", async () => {
    const { key } = await setup();
    expect((await send(null, "initialize")).status).toBe(401);
    const { body } = await send(key, "initialize", {
      protocolVersion: "2025-06-18",
    });
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        serverInfo: { name: "hackclub-rsvp" },
      },
    });
    const note = await mcp(
      req(key, "POST", { jsonrpc: "2.0", method: "notifications/initialized" }),
    );
    expect(note.status).toBe(202);
    expect((await send(key, "nope")).body.error.code).toBe(-32601);
    expect((await read(mcp(req(key, "POST", [])))).body.error.code).toBe(
      -32600,
    );
  });

  it("offers only the tools the key can use", async () => {
    const { ada, mine, key, readKey } = await setup();
    const all = await names(key);
    expect(all).toContain("create_event");
    expect(all).toContain("cancel_rsvp");
    expect(await names(readKey)).toEqual([
      "list_events",
      "get_event",
      "check_registration",
      "list_rsvps",
      "list_changes",
    ]);
    const old = await names((await makeEventKey(mine, ada)).key);
    expect(old).toContain("cancel_rsvp");
    expect(old).not.toContain("list_events");
  });

  it("runs an event from draft to attendee list", async () => {
    const { eve, key } = await setup();
    const made = await call(key, "create_event", {
      title: "Made by AI",
      kind: "ysws",
    });
    expect(made.failed).toBe(false);
    const target = { event: "made-by-ai" };
    await call(key, "update_event", { ...target, capacity: 5 });
    const out = JSON.parse((await call(key, "publish_event", target)).text);
    expect(out.event).toMatchObject({ published: true, capacity: 5 });

    const { rows } = await getPool().query(
      "SELECT id FROM events WHERE slug = 'made-by-ai'",
    );
    await createRsvp(Number(rows[0].id), eve);
    const found = JSON.parse(
      (
        await call(key, "check_registration", {
          ...target,
          email: "eve@example.com",
        })
      ).text,
    );
    expect(found.registered).toBe(true);
    await call(key, "cancel_rsvp", { ...target, rsvp_id: found.rsvp.id });
    const changes = JSON.parse((await call(key, "list_changes", target)).text);
    expect(changes.changes[0].type).toBe("rsvp.cancelled");
  });

  it("can't do through a tool what the key can't do", async () => {
    const { key, readKey } = await setup();
    const refused = await call(readKey, "create_event", {
      title: "No",
      kind: "ysws",
    });
    expect(refused.failed).toBe(true);
    expect(refused.text).toContain("read_only_key");
    expect((await call(key, "list_rsvps", { event: "theirs" })).failed).toBe(
      true,
    );
    expect(await call(key, "list_rsvps")).toEqual({
      failed: true,
      text: "Missing: event.",
    });
  });
});

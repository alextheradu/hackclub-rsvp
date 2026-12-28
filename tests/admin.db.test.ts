import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminStats,
  deleteEventForever,
  dropFormerAdmins,
  isAdminEmail,
  joinEventOrg,
  leaveEventOrg,
  listAllEvents,
  listUsers,
  outboxCounts,
  setUserBanned,
} from "@/lib/admin";
import { userFromSessionToken } from "@/lib/auth";
import { signSession } from "@/lib/session";
import { canManageEvent } from "@/lib/events";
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

async function makeUser(handle: string): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle],
  );
  return Number(rows[0].id);
}

async function makeEvent(slug: string, title: string, orgName = "Club") {
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ($1, $2) RETURNING id",
    [orgName, `${slug}-org`],
  );
  const event = await getPool().query(
    `INSERT INTO events (org_id, slug, title, kind) VALUES ($1, $2, $3, 'ysws')
     RETURNING id`,
    [org.rows[0].id, slug, title],
  );
  return Number(event.rows[0].id);
}

describe("isAdminEmail", () => {
  it("matches listed emails, ignoring case and spaces", () => {
    const list = " me@example.com , Other@Example.com";
    expect(isAdminEmail("ME@example.com", list)).toBe(true);
    expect(isAdminEmail("other@example.com", list)).toBe(true);
  });

  it("is false for anyone else, or when nothing is configured", () => {
    expect(isAdminEmail("me@example.com", "you@example.com")).toBe(false);
    expect(isAdminEmail("me@example.com", undefined)).toBe(false);
    expect(isAdminEmail("me@example.com", "")).toBe(false);
    expect(isAdminEmail("", ",")).toBe(false);
  });
});

describe("joinEventOrg", () => {
  it("lets the admin manage the event, and is safe to repeat", async () => {
    const admin = await makeUser("admin");
    const eventId = await makeEvent("hack-night", "Hack Night");
    expect(await canManageEvent(admin, eventId)).toBe(false);

    expect(await joinEventOrg(admin, "hack-night")).toBe(true);
    expect(await joinEventOrg(admin, "hack-night")).toBe(true);
    expect(await canManageEvent(admin, eventId)).toBe(true);
  });

  it("returns false for an event that doesn't exist", async () => {
    const admin = await makeUser("admin");
    expect(await joinEventOrg(admin, "nope-nope")).toBe(false);
  });
});

describe("listAllEvents", () => {
  it("lists events from every org and searches title, slug and org", async () => {
    const admin = await makeUser("admin");
    await makeEvent("hack-night", "Hack Night", "Brooklyn Club");
    await makeEvent("game-jam", "Game Jam", "Boston Club");

    expect((await listAllEvents(admin)).map((e) => e.slug).sort()).toEqual([
      "game-jam",
      "hack-night",
    ]);
    expect((await listAllEvents(admin, "JAM")).map((e) => e.slug)).toEqual([
      "game-jam",
    ]);
    expect((await listAllEvents(admin, "brooklyn")).map((e) => e.slug)).toEqual(
      ["hack-night"],
    );
  });

  it("treats % and _ in a search literally", async () => {
    const admin = await makeUser("admin");
    await makeEvent("hack-night", "Hack Night");
    expect(await listAllEvents(admin, "%")).toEqual([]);
    expect(await listAllEvents(admin, "_")).toEqual([]);
  });

  it("marks events whose org the admin already belongs to", async () => {
    const admin = await makeUser("admin");
    await makeEvent("hack-night", "Hack Night");
    expect((await listAllEvents(admin))[0].member).toBe(false);
    await joinEventOrg(admin, "hack-night");
    expect((await listAllEvents(admin))[0].member).toBe(true);
  });
});

describe("listUsers", () => {
  it("searches by email or name and lists each user's orgs", async () => {
    const admin = await makeUser("admin");
    await makeUser("someone");
    await makeEvent("hack-night", "Hack Night", "Brooklyn Club");
    await joinEventOrg(admin, "hack-night");

    const found = await listUsers("admin@");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      email: "admin@example.com",
      orgs: ["Brooklyn Club"],
      rsvps: 0,
    });
    expect(await listUsers()).toHaveLength(2);
  });
});

describe("adminStats and outboxCounts", () => {
  it("counts rows across the site", async () => {
    await makeUser("admin");
    await makeEvent("hack-night", "Hack Night");
    await getPool().query(
      `INSERT INTO outbox (channel, kind, payload, status)
       VALUES ('email', 'x', '{}', 'failed'), ('slack', 'x', '{}', 'pending'),
              ('email', 'x', '{}', 'sent')`,
    );

    expect(await adminStats()).toMatchObject({
      users: 1,
      orgs: 1,
      events: 1,
      outboxPending: 1,
      outboxFailed: 1,
    });
    expect(await outboxCounts()).toEqual([
      { channel: "email", pending: 0, failed: 1 },
      { channel: "slack", pending: 1, failed: 0 },
      { channel: "webhook", pending: 0, failed: 0 },
    ]);
  });
});

describe("leaveEventOrg", () => {
  it("drops a membership from Manage but never a real organizer's", async () => {
    const admin = await makeUser("admin");
    const eventId = await makeEvent("hack", "Hack");
    await joinEventOrg(admin, "hack");
    expect((await listAllEvents(admin))[0]).toMatchObject({
      member: true,
      joined: true,
    });
    await leaveEventOrg(admin, "hack");
    expect(await canManageEvent(admin, eventId)).toBe(false);

    await getPool().query(
      `INSERT INTO org_members (org_id, user_id, role)
       SELECT org_id, $1, 'owner' FROM events WHERE id = $2`,
      [admin, eventId],
    );
    await leaveEventOrg(admin, "hack");
    expect(await canManageEvent(admin, eventId)).toBe(true);
  });
});

describe("deleteEventForever", () => {
  it("deletes the event and its RSVPs", async () => {
    const eventId = await makeEvent("hack", "Hack");
    const guest = await makeUser("guest");
    await getPool().query(
      "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, 'confirmed')",
      [eventId, guest],
    );
    const remove = async () => ({ ok: false, reason: "no_domain" }) as const;
    expect(await deleteEventForever("hack", remove)).toBe("ok");
    const { rows } = await getPool().query(
      "SELECT (SELECT count(*) FROM events)::int AS events, (SELECT count(*) FROM rsvps)::int AS rsvps",
    );
    expect(rows[0]).toEqual({ events: 0, rsvps: 0 });
  });

  it("deletes the event's logo and font files from storage", async () => {
    await makeEvent("hack", "Hack");
    await getPool().query(
      "UPDATE events SET logo_key = 'logos/1/abc.png', font_key = 'fonts/1/abc.woff2'",
    );
    const deleted: string[] = [];
    const storage = {
      put: async () => {},
      get: async () => null,
      delete: async (key: string) => void deleted.push(key),
    };
    const remove = async () => ({ ok: false, reason: "no_domain" }) as const;
    expect(await deleteEventForever("hack", remove, storage)).toBe("ok");
    expect(deleted).toEqual(["logos/1/abc.png", "fonts/1/abc.woff2"]);
  });

  it("keeps the event when Cloudflare refuses to drop its domain", async () => {
    await makeEvent("hack", "Hack");
    const remove = async () =>
      ({ ok: false, reason: "cloudflare_error" }) as const;
    expect(await deleteEventForever("hack", remove)).toBe("cloudflare_error");
    expect(await deleteEventForever("nope", remove)).toBe("not_found");
    const { rows } = await getPool().query("SELECT slug FROM events");
    expect(rows).toEqual([{ slug: "hack" }]);
  });
});

describe("dropFormerAdmins", () => {
  it("takes back what someone joined as an admin, once they aren't one", async () => {
    await makeEvent("hack", "Hack");
    const ids: Record<string, number> = {};
    for (const name of ["still", "former", "unverified", "owner"]) {
      ids[name] = await makeUser(name);
      await getPool().query(
        `UPDATE users SET email = $1, email_verified = $2 WHERE id = $3`,
        [`${name}@x.co`, name !== "unverified", ids[name]],
      );
      await getPool().query(
        "INSERT INTO org_members (org_id, user_id, role) SELECT id, $1, $2 FROM orgs LIMIT 1",
        [ids[name], name === "owner" ? "owner" : "admin"],
      );
    }
    vi.stubEnv("ADMIN_EMAILS", "still@x.co,unverified@x.co");
    expect(await dropFormerAdmins()).toBe(2);
    vi.unstubAllEnvs();
    const { rows } = await getPool().query(
      "SELECT user_id::int AS id FROM org_members WHERE user_id = ANY($1) ORDER BY user_id",
      [Object.values(ids)],
    );
    expect(rows.map((r) => r.id)).toEqual([ids.still, ids.owner]);
  });
});

describe("setUserBanned", () => {
  it("ends sessions, frees seats, and can be undone", async () => {
    const secret = "test-secret-test-secret-test-secret";
    const eventId = await makeEvent("hack", "Hack");
    await getPool().query("UPDATE events SET capacity = 1 WHERE id = $1", [
      eventId,
    ]);
    const bad = await makeUser("bad");
    const next = await makeUser("next");
    await getPool().query(
      `INSERT INTO rsvps (event_id, user_id, status, created_at)
       VALUES ($1, $2, 'confirmed', now() - interval '1 minute'),
              ($1, $3, 'waitlisted', now())`,
      [eventId, bad, next],
    );
    const token = signSession({ uid: bad }, secret);

    await setUserBanned(bad, true);
    expect(await userFromSessionToken(token, secret)).toBeNull();
    expect((await listUsers("bad"))[0].banned).toBe(true);
    const { rows } = await getPool().query(
      "SELECT user_id, status FROM rsvps ORDER BY user_id",
    );
    expect(rows.map((r) => [Number(r.user_id), r.status])).toEqual([
      [bad, "cancelled"],
      [next, "confirmed"],
    ]);

    await setUserBanned(bad, false);
    expect((await userFromSessionToken(token, secret))?.id).toBe(bad);
  });
});

describe("admin actions when a sub-RSVP shares a top-level name", () => {
  // "kickoff" exists twice: under the YSWS "my-ysws", and as its own event.
  async function setup() {
    const parentId = await makeEvent("my-ysws", "My YSWS");
    const sub = await getPool().query(
      `INSERT INTO events (org_id, parent_id, slug, title, kind)
       SELECT org_id, id, 'kickoff', 'Sub kickoff', 'ysws' FROM events
       WHERE id = $1 RETURNING id`,
      [parentId],
    );
    const topId = await makeEvent("kickoff", "Top kickoff", "Other Club");
    return { parentId, subId: Number(sub.rows[0].id), topId };
  }

  it("lists sub-RSVPs too, each with the key its actions use", async () => {
    const admin = await makeUser("admin");
    await setup();
    const events = await listAllEvents(admin);
    expect(events.map((e) => [e.title, e.key]).sort()).toEqual([
      ["My YSWS", "my-ysws"],
      ["Sub kickoff", "my-ysws.kickoff"],
      ["Top kickoff", "kickoff"],
    ]);
    expect(events.find((e) => e.key === "my-ysws.kickoff")?.parentSlug).toBe(
      "my-ysws",
    );
  });

  it("joins and leaves the org of exactly the event named", async () => {
    const admin = await makeUser("admin");
    const { parentId, subId, topId } = await setup();
    expect(await joinEventOrg(admin, "kickoff")).toBe(true);
    expect(await canManageEvent(admin, topId)).toBe(true);
    expect(await canManageEvent(admin, subId)).toBe(false);
    await leaveEventOrg(admin, "kickoff");
    expect(await canManageEvent(admin, topId)).toBe(false);

    // A sub-RSVP shares its program's org, so managing one opens both.
    expect(await joinEventOrg(admin, "my-ysws.kickoff")).toBe(true);
    expect(await canManageEvent(admin, subId)).toBe(true);
    expect(await canManageEvent(admin, parentId)).toBe(true);
    expect(await canManageEvent(admin, topId)).toBe(false);
    await leaveEventOrg(admin, "my-ysws.kickoff");
    expect(await canManageEvent(admin, subId)).toBe(false);

    expect(await joinEventOrg(admin, "my-ysws.nope")).toBe(false);
  });

  const remove = async () => ({ ok: false, reason: "no_domain" }) as const;
  const slugsLeft = async () => {
    const { rows } = await getPool().query(
      `SELECT e.slug, p.slug AS parent FROM events e
       LEFT JOIN events p ON p.id = e.parent_id ORDER BY e.id`,
    );
    return rows.map((r) => (r.parent ? `${r.parent}.${r.slug}` : r.slug));
  };

  it("deletes the top-level event and leaves the sub-RSVP alone", async () => {
    await setup();
    expect(await deleteEventForever("kickoff", remove)).toBe("ok");
    expect(await slugsLeft()).toEqual(["my-ysws", "my-ysws.kickoff"]);
  });

  it("deletes one sub-RSVP and its RSVPs, leaving its program", async () => {
    const { subId } = await setup();
    const guest = await makeUser("guest");
    await getPool().query(
      "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, 'confirmed')",
      [subId, guest],
    );
    expect(await deleteEventForever("my-ysws.kickoff", remove)).toBe("ok");
    expect(await slugsLeft()).toEqual(["my-ysws", "kickoff"]);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM rsvps",
    );
    expect(rows[0].n).toBe(0);
  });

  it("deletes a program together with its sub-RSVPs", async () => {
    await setup();
    expect(await deleteEventForever("my-ysws", remove)).toBe("ok");
    expect(await slugsLeft()).toEqual(["kickoff"]);
  });
});

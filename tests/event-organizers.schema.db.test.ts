import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

async function seed() {
  const pool = getPool();
  const users = await pool.query(
    `INSERT INTO users (hca_id, email) VALUES
       ('ident!owner', 'owner@example.com'),
       ('ident!admin', 'admin@example.com'),
       ('ident!co', 'co@example.com'),
       ('ident!prog', 'prog@example.com')
     RETURNING id`,
  );
  const [owner, admin, co, prog] = users.rows.map((r) => Number(r.id));
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const orgId = Number(org.rows[0].id);
  await pool.query(
    `INSERT INTO org_members (org_id, user_id, role) VALUES
       ($1, $2, 'owner'), ($1, $3, 'admin')`,
    [orgId, owner, admin],
  );
  const event = async (slug: string, parentId: number | null = null) => {
    const { rows } = await pool.query(
      `INSERT INTO events (org_id, slug, title, kind, parent_id)
       VALUES ($1, $2, 'Event', 'ysws', $3) RETURNING id`,
      [orgId, slug, parentId],
    );
    return Number(rows[0].id);
  };
  const solo = await event("solo-event");
  const program = await event("program");
  const sub = await event("kickoff", program);
  return { owner, admin, co, prog, solo, program, sub };
}

function addOrganizer(eventId: number, userId: number, addedBy?: number) {
  return getPool().query(
    "INSERT INTO event_organizers (event_id, user_id, added_by) VALUES ($1, $2, $3) RETURNING *",
    [eventId, userId, addedBy ?? null],
  );
}

function invite(eventId: number, email: string) {
  return getPool().query(
    "INSERT INTO event_invites (event_id, email) VALUES ($1, $2) RETURNING *",
    [eventId, email],
  );
}

async function managers(eventId: number) {
  const { rows } = await getPool().query(
    "SELECT user_id, role FROM event_managers WHERE event_id = $1 ORDER BY user_id, role",
    [eventId],
  );
  return rows.map((r) => ({ userId: Number(r.user_id), role: r.role }));
}

describe("event_organizers", () => {
  it("stores who was added, by whom and when", async () => {
    const { owner, co, solo } = await seed();
    const { rows } = await addOrganizer(solo, co, owner);
    expect(rows[0]).toMatchObject({
      event_id: String(solo),
      user_id: String(co),
      added_by: String(owner),
    });
    expect(rows[0].created_at).toBeInstanceOf(Date);
  });

  it("holds each person once per event", async () => {
    const { co, solo } = await seed();
    await addOrganizer(solo, co);
    await expect(addOrganizer(solo, co)).rejects.toMatchObject({
      code: "23505",
    });
  });

  it("goes away with the event or the person", async () => {
    const { co, prog, solo, program } = await seed();
    await addOrganizer(solo, co);
    await addOrganizer(program, prog);
    await getPool().query("DELETE FROM events WHERE id = $1", [solo]);
    await getPool().query("DELETE FROM users WHERE id = $1", [prog]);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM event_organizers",
    );
    expect(rows[0].n).toBe(0);
  });

  it("keeps the row when whoever added them is deleted", async () => {
    const { owner, co, solo } = await seed();
    await addOrganizer(solo, co, owner);
    await getPool().query("DELETE FROM org_members WHERE user_id = $1", [
      owner,
    ]);
    await getPool().query("DELETE FROM users WHERE id = $1", [owner]);
    const { rows } = await getPool().query(
      "SELECT added_by FROM event_organizers",
    );
    expect(rows).toEqual([{ added_by: null }]);
  });
});

describe("event_invites", () => {
  it("allows one pending invite per event and email, ignoring case", async () => {
    const { solo, program } = await seed();
    await invite(solo, "Sam@School.org");
    await expect(invite(solo, "sam@school.org")).rejects.toMatchObject({
      code: "23505",
    });
    await expect(invite(program, "sam@school.org")).resolves.toBeTruthy();
  });

  it("goes away with its event", async () => {
    const { solo } = await seed();
    await invite(solo, "sam@school.org");
    await getPool().query("DELETE FROM events WHERE id = $1", [solo]);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM event_invites",
    );
    expect(rows[0].n).toBe(0);
  });
});

describe("event_managers", () => {
  it("has the org's members with their role, and the event's co-organizers", async () => {
    const { owner, admin, co, solo } = await seed();
    await addOrganizer(solo, co);
    expect(await managers(solo)).toEqual([
      { userId: owner, role: "owner" },
      { userId: admin, role: "admin" },
      { userId: co, role: "owner" },
    ]);
  });

  it("gives a program's co-organizers its sub-RSVPs too, not the other way round", async () => {
    const { co, prog, program, sub } = await seed();
    await addOrganizer(program, prog);
    await addOrganizer(sub, co);
    expect((await managers(sub)).map((m) => m.userId)).toContain(prog);
    expect((await managers(program)).map((m) => m.userId)).not.toContain(co);
  });

  it("doesn't give one event's co-organizer another event", async () => {
    const { co, solo, program } = await seed();
    await addOrganizer(solo, co);
    expect((await managers(program)).map((m) => m.userId)).not.toContain(co);
  });

  it("lists an org member who was also added once", async () => {
    const { owner, solo } = await seed();
    await addOrganizer(solo, owner);
    expect(
      (await managers(solo)).filter((m) => m.userId === owner),
    ).toHaveLength(1);
  });
});

describe("org_invites", () => {
  it("is gone", async () => {
    const { rows } = await getPool().query(
      "SELECT to_regclass('org_invites') AS t",
    );
    expect(rows[0].t).toBeNull();
  });
});

import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminStats,
  isAdminEmail,
  joinEventOrg,
  listAllEvents,
  listUsers,
  outboxCounts,
} from "@/lib/admin";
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
    ]);
  });
});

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

async function createOrg() {
  const { rows } = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  return rows[0].id as string;
}

async function insertEvent(orgId: string, extra: Record<string, unknown> = {}) {
  const row = {
    org_id: orgId,
    slug: "my-event",
    title: "My Event",
    starts_at: "2026-12-01T10:00:00Z",
    kind: "ysws",
    ...extra,
  };
  const keys = Object.keys(row);
  return getPool().query(
    `INSERT INTO events (${keys.join(", ")})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})
     RETURNING *`,
    Object.values(row),
  );
}

describe("events schema (migration 002)", () => {
  it("has the new event columns", async () => {
    const { rows } = await getPool().query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'events'`,
    );
    const columns = rows.map((r) => r.column_name);
    for (const name of [
      "kind",
      "timezone",
      "online_url",
      "location_display",
      "cancelled_at",
      "requires_verification",
      "slack_channel_id",
      "website",
    ]) {
      expect(columns).toContain(name);
    }
  });

  it("accepts both event kinds", async () => {
    const orgId = await createOrg();
    await expect(
      insertEvent(orgId, { slug: "a-ysws", kind: "ysws" }),
    ).resolves.toBeDefined();
    await expect(
      insertEvent(orgId, { slug: "an-irl", kind: "irl" }),
    ).resolves.toBeDefined();
  });

  it("rejects an unknown kind", async () => {
    const orgId = await createOrg();
    await expect(insertEvent(orgId, { kind: "party" })).rejects.toThrow();
  });

  it("requires a kind", async () => {
    const orgId = await createOrg();
    await expect(
      getPool().query(
        `INSERT INTO events (org_id, slug, title, starts_at)
         VALUES ($1, 'no-kind', 'No kind', now())`,
        [orgId],
      ),
    ).rejects.toThrow();
  });

  it("defaults timezone to UTC, requires_verification to false, cancelled_at to null", async () => {
    const orgId = await createOrg();
    const { rows } = await insertEvent(orgId);
    expect(rows[0]).toMatchObject({
      timezone: "UTC",
      requires_verification: false,
      cancelled_at: null,
      online_url: null,
      location_display: null,
      slack_channel_id: null,
      website: null,
    });
  });
});

describe("public list (migration 033)", () => {
  it("leaves every event out until someone lists it", async () => {
    const orgId = await createOrg();
    const { rows } = await insertEvent(orgId);
    expect(rows[0].listed).toBe(false);
    await expect(
      insertEvent(orgId, { slug: "either-or", listed: null }),
    ).rejects.toThrow(/not-null/);
  });
});

describe("optional start date (migration 010)", () => {
  it("allows a YSWS event without a start", async () => {
    const orgId = await createOrg();
    const { rows } = await insertEvent(orgId, { starts_at: null });
    expect(rows[0].starts_at).toBeNull();
  });

  it("still requires a start for an IRL event", async () => {
    const orgId = await createOrg();
    await expect(
      insertEvent(orgId, { kind: "irl", starts_at: null }),
    ).rejects.toThrow(/events_irl_needs_start/);
  });
});

describe("sub-RSVPs (migration 019)", () => {
  async function parentAndOrg() {
    const orgId = await createOrg();
    const { rows } = await insertEvent(orgId, { slug: "my-ysws" });
    return { orgId, parentId: rows[0].id as string };
  }

  it("leaves existing events top-level, not requiring a parent RSVP", async () => {
    const { rows } = await insertEvent(await createOrg());
    expect(rows[0].parent_id).toBeNull();
    expect(rows[0].subs_require_parent).toBe(false);
  });

  it("still keeps top-level slugs unique", async () => {
    const orgId = await createOrg();
    await insertEvent(orgId);
    await expect(insertEvent(orgId)).rejects.toThrow(/events_slug_key/);
  });

  it("lets a sub-RSVP reuse a slug across parents but not within one", async () => {
    const { orgId, parentId } = await parentAndOrg();
    const other = await insertEvent(orgId, { slug: "other-ysws" });
    await insertEvent(orgId, { slug: "kickoff", parent_id: parentId });
    await insertEvent(orgId, { slug: "kickoff", parent_id: other.rows[0].id });
    // A top-level event can share the name too: its address is different.
    await insertEvent(orgId, { slug: "kickoff" });
    await expect(
      insertEvent(orgId, { slug: "kickoff", parent_id: parentId }),
    ).rejects.toThrow(/events_parent_slug_key/);
  });

  it("refuses a sub-RSVP in a different org than its parent", async () => {
    const { parentId } = await parentAndOrg();
    const { rows } = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Other', 'other') RETURNING id",
    );
    await expect(
      insertEvent(rows[0].id, { slug: "kickoff", parent_id: parentId }),
    ).rejects.toThrow(/events_parent_fkey/);
  });

  it("refuses a parent that doesn't exist, and an event as its own parent", async () => {
    const { orgId, parentId } = await parentAndOrg();
    await expect(
      insertEvent(orgId, { slug: "kickoff", parent_id: "999999" }),
    ).rejects.toThrow(/events_parent_fkey/);
    await expect(
      getPool().query("UPDATE events SET parent_id = id WHERE id = $1", [
        parentId,
      ]),
    ).rejects.toThrow(/events_parent_not_self/);
  });

  it("refuses to delete a parent that still has sub-RSVPs", async () => {
    const { orgId, parentId } = await parentAndOrg();
    await insertEvent(orgId, { slug: "kickoff", parent_id: parentId });
    await expect(
      getPool().query("DELETE FROM events WHERE id = $1", [parentId]),
    ).rejects.toThrow(/events_parent_fkey/);
    // Deleting the whole org still takes both.
    await getPool().query("DELETE FROM orgs WHERE id = $1", [orgId]);
    const { rows } = await getPool().query("SELECT count(*) FROM events");
    expect(rows[0].count).toBe("0");
  });
});

describe("RSVP open and close dates (migration 024)", () => {
  const JAN_1 = "2027-01-01T00:00:00Z";
  const JAN_2 = "2027-01-02T00:00:00Z";

  it("are empty unless set, and either can be set alone", async () => {
    const orgId = await createOrg();
    const { rows } = await insertEvent(orgId);
    expect(rows[0]).toMatchObject({
      rsvps_open_at: null,
      rsvps_close_at: null,
    });
    await insertEvent(orgId, { slug: "opens", rsvps_open_at: JAN_1 });
    await insertEvent(orgId, { slug: "closes", rsvps_close_at: JAN_1 });
  });

  it("must close after they open", async () => {
    const orgId = await createOrg();
    await insertEvent(orgId, { rsvps_open_at: JAN_1, rsvps_close_at: JAN_2 });
    for (const [open, close] of [
      [JAN_2, JAN_1],
      [JAN_1, JAN_1],
    ]) {
      await expect(
        insertEvent(orgId, {
          slug: "backwards",
          rsvps_open_at: open,
          rsvps_close_at: close,
        }),
      ).rejects.toThrow(/events_rsvp_window/);
    }
  });
});

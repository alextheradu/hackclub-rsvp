import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { createEventFromValues } from "@/lib/event-create";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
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

async function makeUser() {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ('ident!a', 'a@example.com', 'Ada') RETURNING id",
  );
  return { id: Number(rows[0].id), name: "Ada", email: "a@example.com" };
}

async function makeOrg(slug: string, memberId?: number): Promise<number> {
  const pool = getPool();
  const { rows } = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ($1, $1) RETURNING id",
    [slug],
  );
  const id = Number(rows[0].id);
  if (memberId !== undefined) {
    await pool.query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [id, memberId],
    );
  }
  return id;
}

const IRL = {
  kind: "irl",
  title: "Hack Night",
  startsLocal: "2027-01-10T18:00",
  timezone: "America/New_York",
};

async function eventRow(slug: string) {
  const { rows } = await getPool().query(
    "SELECT org_id, starts_at, timezone, published_at FROM events WHERE slug = $1",
    [slug],
  );
  return rows[0];
}

describe("createEventFromValues", () => {
  it("creates a draft in an org the user belongs to", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    const result = await createEventFromValues(user, {
      ...IRL,
      org: String(orgId),
    });
    expect(result).toEqual({ ok: true, key: "hack-night" });
    const row = await eventRow("hack-night");
    expect(Number(row.org_id)).toBe(orgId);
    expect(row.starts_at.toISOString()).toBe("2027-01-10T23:00:00.000Z");
    expect(row.published_at).toBeNull();
  });

  it("says nothing about a program someone else runs", async () => {
    const user = await makeUser();
    const theirs = await makeOrg("theirs");
    await getPool().query(
      `WITH p AS (
         INSERT INTO events (org_id, slug, title, kind)
         VALUES ($1, 'secret', 'Secret', 'ysws') RETURNING id)
       INSERT INTO events (org_id, parent_id, slug, title, kind, starts_at)
       SELECT $1, id, 'kickoff', 'Kickoff', 'irl', now() FROM p`,
      [theirs],
    );
    const answers = [];
    for (const [parent, slug] of [
      ["secret", "kickoff"],
      ["secret", "free-name"],
      ["nothing-here", "kickoff"],
    ])
      answers.push(await createEventFromValues(user, { ...IRL, parent, slug }));
    expect(answers[0]).toMatchObject({ ok: false });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });

  it("keeps organization names to the form's length", async () => {
    const user = await makeUser();
    const orgName = "x".repeat(81);
    expect(await createEventFromValues(user, { ...IRL, orgName })).toEqual({
      ok: false,
      error: "Keep it to 80 characters.",
      field: "orgName",
    });
  });

  it("makes a new org when the user has none", async () => {
    const user = await makeUser();
    const result = await createEventFromValues(user, {
      ...IRL,
      orgName: "Night Owls",
    });
    expect(result.ok).toBe(true);
    const { rows } = await getPool().query(
      "SELECT o.name FROM orgs o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = $1",
      [user.id],
    );
    expect(rows.map((r) => r.name)).toEqual(["Night Owls"]);
  });

  it("names the new org after the user when no name is given", async () => {
    const user = await makeUser();
    await createEventFromValues(user, IRL);
    const { rows } = await getPool().query("SELECT name FROM orgs");
    expect(rows.map((r) => r.name)).toEqual(["Ada"]);
  });

  it("rejects an org the user isn't in", async () => {
    const user = await makeUser();
    await makeOrg("mine", user.id);
    const theirs = await makeOrg("theirs");
    expect(
      await createEventFromValues(user, { ...IRL, org: String(theirs) }),
    ).toEqual({
      ok: false,
      error: "You are not a member of that organization.",
      field: "org",
    });
  });

  it("rejects a taken URL name", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await createEventFromValues(user, { ...IRL, org: String(orgId) });
    expect(
      await createEventFromValues(user, { ...IRL, org: String(orgId) }),
    ).toEqual({
      ok: false,
      error: "That URL name is already taken. Try another.",
      field: "slug",
    });
  });

  it("asks for a kind", async () => {
    const user = await makeUser();
    expect(await createEventFromValues(user, { ...IRL, kind: "" })).toEqual({
      ok: false,
      error: "Pick what kind of event this is.",
      field: "kind",
    });
  });

  it("creates a sub-RSVP under a program the user organizes", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await createEventFromValues(user, {
      kind: "ysws",
      title: "Blot",
      org: String(orgId),
    });
    const result = await createEventFromValues(user, {
      ...IRL,
      title: "Kickoff",
      parent: "blot",
    });
    expect(result).toEqual({ ok: true, key: "blot.kickoff" });
  });

  it("stops after 10 creates an hour", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    for (let i = 0; i < 10; i++) {
      await createEventFromValues(user, {
        ...IRL,
        title: `Night ${i}`,
        org: String(orgId),
      });
    }
    expect(
      await createEventFromValues(user, {
        ...IRL,
        title: "One too many",
        org: String(orgId),
      }),
    ).toEqual({ ok: false, error: RATE_LIMIT_MESSAGE });
  });
});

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
  const user = await pool.query(
    "INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@example.com') RETURNING id",
  );
  const orgs = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club'), ('Other', 'other') RETURNING id",
  );
  return {
    userId: Number(user.rows[0].id),
    club: Number(orgs.rows[0].id),
    other: Number(orgs.rows[1].id),
  };
}

function invite(orgId: number, email: string, invitedBy: number | null) {
  return getPool().query(
    "INSERT INTO org_invites (org_id, email, invited_by) VALUES ($1, $2, $3) RETURNING *",
    [orgId, email, invitedBy],
  );
}

describe("org_invites", () => {
  it("stores the org, email and who sent it", async () => {
    const { userId, club } = await seed();
    const { rows } = await invite(club, "sam@school.org", userId);
    expect(rows[0]).toMatchObject({
      email: "sam@school.org",
      org_id: String(club),
      invited_by: String(userId),
    });
    expect(rows[0].created_at).toBeInstanceOf(Date);
  });

  it("allows one pending invite per org and email, ignoring case", async () => {
    const { userId, club, other } = await seed();
    await invite(club, "Sam@School.org", userId);
    await expect(invite(club, "sam@school.org", userId)).rejects.toMatchObject({
      code: "23505",
    });
    await expect(invite(other, "sam@school.org", userId)).resolves.toBeTruthy();
  });

  it("goes away with its org", async () => {
    const { userId, club } = await seed();
    await invite(club, "sam@school.org", userId);
    await getPool().query("DELETE FROM orgs WHERE id = $1", [club]);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM org_invites",
    );
    expect(rows[0].n).toBe(0);
  });

  it("stays when the person who sent it is deleted", async () => {
    const { userId, club } = await seed();
    await invite(club, "sam@school.org", userId);
    await getPool().query("DELETE FROM users WHERE id = $1", [userId]);
    const { rows } = await getPool().query(
      "SELECT invited_by FROM org_invites",
    );
    expect(rows).toEqual([{ invited_by: null }]);
  });
});

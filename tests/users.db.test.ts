import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import type { HcaProfile } from "@/lib/hca";
import { backfillSlackNames, upsertUser } from "@/lib/users";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const profile: HcaProfile = {
  sub: "ident!abc123",
  email: "ada@example.com",
  email_verified: true,
  name: "Ada Lovelace",
  given_name: "Ada",
  family_name: "Lovelace",
  nickname: "ada",
  slack_id: "U0ADA",
  verification_status: "verified",
  ysws_eligible: true,
};

const AVATAR = "https://avatars.slack-edge.com/2026-01-01/abc_192.png";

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

describe("upsertUser", () => {
  it("creates a user and reports isNew on first login", async () => {
    const result = await upsertUser(profile);
    expect(result.isNew).toBe(true);
    const { rows } = await getPool().query(
      "SELECT * FROM users WHERE id = $1",
      [result.id],
    );
    expect(rows[0]).toMatchObject({
      hca_id: "ident!abc123",
      email: "ada@example.com",
      email_verified: true,
      name: "Ada Lovelace",
      given_name: "Ada",
      family_name: "Lovelace",
      nickname: "ada",
      slack_id: "U0ADA",
      verification_status: "verified",
      ysws_eligible: true,
    });
    expect(rows[0].last_login_at).not.toBeNull();
  });

  it("updates the same row on a second login and reports isNew false", async () => {
    const first = await upsertUser(profile);
    const second = await upsertUser({
      ...profile,
      email: "ada@new-address.example",
      name: "Ada L.",
      ysws_eligible: false,
    });
    expect(second).toEqual({ id: first.id, isNew: false, banned: false });

    const { rows } = await getPool().query("SELECT * FROM users");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      email: "ada@new-address.example",
      name: "Ada L.",
      ysws_eligible: false,
    });
  });

  it("moves last_login_at and updated_at forward on a second login", async () => {
    const { id } = await upsertUser(profile);
    await getPool().query(
      "UPDATE users SET last_login_at = now() - interval '1 day', updated_at = now() - interval '1 day' WHERE id = $1",
      [id],
    );
    await upsertUser(profile);
    const { rows } = await getPool().query(
      "SELECT last_login_at > now() - interval '1 minute' AS login, updated_at > now() - interval '1 minute' AS upd FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ login: true, upd: true });
  });

  it("stores missing optional claims as NULL", async () => {
    const { id } = await upsertUser({
      sub: "ident!min",
      email: "min@example.com",
    });
    const { rows } = await getPool().query(
      "SELECT slack_id, name, ysws_eligible FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0]).toEqual({
      slack_id: null,
      name: null,
      ysws_eligible: null,
    });
  });

  it("stores the Slack avatar URL", async () => {
    const { id } = await upsertUser(profile, AVATAR);
    const { rows } = await getPool().query(
      "SELECT avatar_url FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0].avatar_url).toBe(AVATAR);
  });

  it("keeps the old avatar when Slack is unreachable on a later login", async () => {
    const { id } = await upsertUser(profile, AVATAR);
    await upsertUser(profile, null);
    const { rows } = await getPool().query(
      "SELECT avatar_url FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0].avatar_url).toBe(AVATAR);
  });

  it("replaces the avatar when Slack returns a new one", async () => {
    const { id } = await upsertUser(profile, AVATAR);
    const next = "https://avatars.slack-edge.com/2026-11-03/new_192.png";
    await upsertUser(profile, next);
    const { rows } = await getPool().query(
      "SELECT avatar_url FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0].avatar_url).toBe(next);
  });

  it("clears the avatar when the Slack account is unlinked", async () => {
    const { id } = await upsertUser(profile, AVATAR);
    await upsertUser({ ...profile, slack_id: undefined }, null);
    const { rows } = await getPool().query(
      "SELECT avatar_url FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0].avatar_url).toBeNull();
  });

  it("stores the Slack name and keeps it when Slack is unreachable later", async () => {
    const { id } = await upsertUser(profile, AVATAR, "ada");
    await upsertUser(profile, null, null);
    const { rows } = await getPool().query(
      "SELECT name, slack_name FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ name: "Ada Lovelace", slack_name: "ada" });
  });

  it("clears the Slack name when the Slack account is unlinked", async () => {
    const { id } = await upsertUser(profile, AVATAR, "ada");
    await upsertUser({ ...profile, slack_id: undefined }, null, null);
    const { rows } = await getPool().query(
      "SELECT slack_name FROM users WHERE id = $1",
      [id],
    );
    expect(rows[0].slack_name).toBeNull();
  });

  it("keeps different hca_ids as different users even with the same email", async () => {
    const a = await upsertUser(profile);
    const b = await upsertUser({ ...profile, sub: "ident!other" });
    expect(b.id).not.toBe(a.id);
    expect(b.isNew).toBe(true);
  });

  it("20 parallel first logins for one user create exactly one row", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => upsertUser(profile)),
    );
    expect(results.filter((r) => r.isNew)).toHaveLength(1);
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM users",
    );
    expect(rows[0].n).toBe(1);
  });
});

describe("backfillSlackNames", () => {
  it("fills in missing Slack names and leaves everyone else alone", async () => {
    const missing = await upsertUser(profile);
    const named = await upsertUser(
      { ...profile, sub: "ident!named", slack_id: "U0NAMED" },
      null,
      "grace",
    );
    const noSlack = await upsertUser({
      ...profile,
      sub: "ident!noslack",
      slack_id: undefined,
    });
    const asked: string[] = [];
    const filled = await backfillSlackNames(50, async (slackId) => {
      asked.push(slackId!);
      return { avatarUrl: AVATAR, slackName: "ada", timeZone: null };
    });
    expect(filled).toBe(1);
    expect(asked).toEqual(["U0ADA"]);
    const { rows } = await getPool().query(
      "SELECT id::int, slack_name, avatar_url FROM users ORDER BY id",
    );
    expect(rows).toEqual([
      { id: missing.id, slack_name: "ada", avatar_url: AVATAR },
      { id: named.id, slack_name: "grace", avatar_url: null },
      { id: noSlack.id, slack_name: null, avatar_url: null },
    ]);
  });

  it("leaves the name empty when Slack has no answer", async () => {
    await upsertUser(profile);
    const filled = await backfillSlackNames(50, async () => ({
      avatarUrl: null,
      slackName: null,
      timeZone: null,
    }));
    expect(filled).toBe(0);
  });
});

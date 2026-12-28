import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setUserBanned } from "@/lib/admin";
import { userFromSessionToken } from "@/lib/auth";
import { closePool, getPool } from "@/lib/db";
import type { HcaProfile } from "@/lib/hca";
import { attendeeFromHcaToken } from "@/lib/attendee";
import { cancelRsvp, createRsvp } from "@/lib/rsvps";
import { signSession } from "@/lib/session";
import {
  backfillSlackNames,
  createSlackOnlyUser,
  endSessions,
  upsertUser,
} from "@/lib/users";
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
    expect(second).toMatchObject({
      id: first.id,
      isNew: false,
      banned: false,
    });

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

describe("signing in after RSVPing from Slack", () => {
  const noProfile = async () => ({
    slackName: "ada",
    avatarUrl: null,
    timeZone: null,
  });

  async function makeEvent(slug: string, capacity: number | null = null) {
    const { rows } = await getPool().query(
      `WITH org AS (
         INSERT INTO orgs (name, slug) VALUES ($1, $1) RETURNING id)
       INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity)
       SELECT now(), id, $1, $1, now() + interval '7 days', 'irl', $2 FROM org
       RETURNING id`,
      [slug, capacity],
    );
    return Number(rows[0].id);
  }

  async function liveRsvps() {
    const { rows } = await getPool().query(
      `SELECT event_id::int AS event, user_id::int AS "user", status
       FROM rsvps WHERE status <> 'cancelled' ORDER BY event_id, user_id`,
    );
    return rows;
  }

  it("turns the Slack-only person into the real account", async () => {
    const event = await makeEvent("one");
    const slackOnly = await createSlackOnlyUser("U0ADA", noProfile);
    await createRsvp(event, slackOnly);
    const { id } = await upsertUser(profile);
    expect(id).toBe(slackOnly);
    const { rows } = await getPool().query("SELECT hca_id, email FROM users");
    expect(rows).toEqual([
      { hca_id: "ident!abc123", email: "ada@example.com" },
    ]);
    expect(await liveRsvps()).toEqual([
      { event, user: id, status: "confirmed" },
    ]);
  });

  it("does the same for a sign-in through the API", async () => {
    const slackOnly = await createSlackOnlyUser("U0ADA", noProfile);
    const result = await attendeeFromHcaToken("t", async () =>
      Response.json(profile),
    );
    expect(result).toEqual({ ok: true, userId: slackOnly });
    const { rows } = await getPool().query(
      "SELECT email, email_verified FROM users",
    );
    expect(rows).toEqual([{ email: "ada@example.com", email_verified: true }]);
  });

  it("merges into an account that wasn't linked to Slack yet", async () => {
    const { id: real } = await upsertUser({ ...profile, slack_id: undefined });
    const { id: other } = await upsertUser({ sub: "ident!o", email: "o@x.co" });
    const slackOnly = await createSlackOnlyUser("U0ADA", noProfile);
    const [moved, both, better, left] = [
      await makeEvent("moved"),
      await makeEvent("both", 2),
      await makeEvent("better", 1),
      await makeEvent("left"),
    ];
    await createRsvp(moved, slackOnly);
    // Both seats are theirs, so someone else is waiting for one.
    await createRsvp(both, real);
    await createRsvp(both, slackOnly);
    await createRsvp(both, other);
    await createRsvp(better, slackOnly);
    await createRsvp(better, real);
    await createRsvp(left, slackOnly);
    await cancelRsvp(left, slackOnly);

    expect((await upsertUser(profile)).id).toBe(real);
    expect(await liveRsvps()).toEqual([
      { event: moved, user: real, status: "confirmed" },
      { event: both, user: real, status: "confirmed" },
      { event: both, user: other, status: "confirmed" },
      { event: better, user: real, status: "confirmed" },
    ]);
    const { rows } = await getPool().query(
      "SELECT 1 FROM users WHERE id = $1",
      [slackOnly],
    );
    expect(rows).toHaveLength(0);
  });

  it("carries a ban over, whichever way they sign in", async () => {
    const ban = (id: number) =>
      getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [id]);
    await upsertUser({ ...profile, slack_id: undefined });
    await ban(await createSlackOnlyUser("U0ADA", noProfile));
    expect((await upsertUser(profile)).banned).toBe(true);

    await ban(await createSlackOnlyUser("U0NEW", noProfile));
    const fresh = { sub: "ident!n", email: "n@x.co", slack_id: "U0NEW" };
    expect((await upsertUser(fresh)).banned).toBe(true);
  });

  it.each(["real", "slack"] as const)(
    "gives up the seats when the %s account was the banned one",
    async (banned) => {
      const event = await makeEvent("full", 1);
      const { id: real } = await upsertUser({
        ...profile,
        slack_id: undefined,
      });
      const { id: other } = await upsertUser({
        sub: "ident!o",
        email: "o@x.co",
      });
      if (banned === "real") await setUserBanned(real, true);
      const slackOnly = await createSlackOnlyUser("U0ADA", noProfile);
      // The seat is held by the account that isn't banned yet.
      await createRsvp(event, banned === "real" ? slackOnly : real);
      await createRsvp(event, other);
      if (banned === "slack") await setUserBanned(slackOnly, true);

      expect((await upsertUser(profile)).banned).toBe(true);
      expect(await liveRsvps()).toEqual([
        { event, user: other, status: "confirmed" },
      ]);
    },
  );

  it("never deadlocks with RSVPs made while signing in", async () => {
    const a = await makeEvent("race-a", 1);
    const b = await makeEvent("race-b", 1);
    for (let i = 0; i < 25; i++) {
      const who = { ...profile, sub: `ident!${i}`, slack_id: `U${i}` };
      const { id: real } = await upsertUser({ ...who, slack_id: undefined });
      const slackOnly = await createSlackOnlyUser(`U${i}`, noProfile);
      await createRsvp(i % 2 ? a : b, slackOnly);
      const results = await Promise.allSettled([
        createRsvp(a, slackOnly),
        createRsvp(b, slackOnly),
        createRsvp(a, real),
        createRsvp(b, real),
        upsertUser(who),
        upsertUser(who),
        setUserBanned(real, i % 3 === 0),
      ]);
      // An RSVP for the account being merged away may find it gone.
      const errors = results.flatMap((r) =>
        r.status === "rejected" ? [String(r.reason)] : [],
      );
      expect(errors.filter((e) => !e.includes("foreign key"))).toEqual([]);
    }
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM rsvps r JOIN users u ON u.id = r.user_id WHERE u.banned_at IS NOT NULL AND r.status <> 'cancelled'",
    );
    expect(rows[0].n).toBe(0);
  });

  it("changes nothing when the sign-in fails partway", async () => {
    const event = await makeEvent("one");
    const slackOnly = await createSlackOnlyUser("U0ADA", noProfile);
    await createRsvp(event, slackOnly);
    // Postgres refuses NUL in text, so this fails after the merge.
    await expect(upsertUser({ ...profile, name: "\0" })).rejects.toThrow();
    const { rows } = await getPool().query("SELECT hca_id FROM users");
    expect(rows).toEqual([{ hca_id: "slack:U0ADA" }]);
  });

  it("makes one person when RSVP is pressed twice at once", async () => {
    const ids = await Promise.all(
      Array.from({ length: 10 }, () => createSlackOnlyUser("U0ADA", noProfile)),
    );
    expect(new Set(ids).size).toBe(1);
  });
});

describe("one account per Slack ID", () => {
  const holders = async () =>
    (
      await getPool().query(
        "SELECT hca_id FROM users WHERE slack_id = 'U0ADA'",
      )
    ).rows.map((row) => row.hca_id);

  it("goes to whoever signed in with it last", async () => {
    await upsertUser(profile);
    await upsertUser({ ...profile, sub: "ident!other" });
    expect(await holders()).toEqual(["ident!other"]);
    await upsertUser(profile);
    expect(await holders()).toEqual(["ident!abc123"]);
  });

  it("moves for a sign-in through the API too", async () => {
    await upsertUser({ ...profile, sub: "ident!other" });
    await attendeeFromHcaToken("t", async () => Response.json(profile));
    expect(await holders()).toEqual(["ident!abc123"]);
  });

  it("doesn't treat a blank Slack ID as one people share", async () => {
    await upsertUser({ ...profile, slack_id: "" });
    await upsertUser({ ...profile, sub: "ident!other", slack_id: "" });
    const { rows } = await getPool().query("SELECT slack_id FROM users");
    expect(rows).toEqual([{ slack_id: null }, { slack_id: null }]);
  });
});

describe("a ban on someone who changes accounts", () => {
  const isBanned = async (id: number) =>
    (
      await getPool().query("SELECT banned_at FROM users WHERE id = $1", [id])
    ).rows[0].banned_at !== null;

  it("follows their Slack ID to the next account, and frees its seats", async () => {
    const { id: old } = await upsertUser(profile);
    await setUserBanned(old, true);
    const next = { ...profile, sub: "ident!next" };
    const { id } = await upsertUser({ ...next, slack_id: undefined });
    const { rows } = await getPool().query(
      `WITH org AS (INSERT INTO orgs (name, slug) VALUES ('c', 'club') RETURNING id)
       INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
       SELECT now(), id, 'party', 'Party', now() + interval '7 days', 'irl' FROM org RETURNING id`,
    );
    await createRsvp(Number(rows[0].id), id);
    expect(await upsertUser(next)).toMatchObject({ id, banned: true });
    expect(await isBanned(id)).toBe(true);
    const live = await getPool().query(
      "SELECT 1 FROM rsvps WHERE status <> 'cancelled'",
    );
    expect(live.rowCount).toBe(0);
  });

  it("follows it through the API too", async () => {
    const { id: old } = await upsertUser(profile);
    await setUserBanned(old, true);
    const result = await attendeeFromHcaToken("t", async () =>
      Response.json({ ...profile, sub: "ident!next" }),
    );
    if (!result.ok) throw new Error(result.reason);
    expect(await isBanned(result.userId)).toBe(true);
  });

  it("keeps their Slack ID when they sign in without one", async () => {
    const { id } = await upsertUser(profile);
    await setUserBanned(id, true);
    await upsertUser({ ...profile, slack_id: undefined });
    // Otherwise an RSVP from Slack would start a clean account.
    expect(await createSlackOnlyUser("U0ADA", async () => ({
      slackName: null,
      avatarUrl: null,
      timeZone: null,
    }))).toBe(id);
  });

  it("keeps their old Slack ID taken when they switch to another", async () => {
    const { id } = await upsertUser(profile);
    await setUserBanned(id, true);
    await upsertUser({ ...profile, slack_id: "U0SECOND" });
    // Otherwise a new account linked to the first one would start clean.
    const next = { ...profile, sub: "ident!next" };
    expect((await upsertUser(next)).banned).toBe(true);
  });

  it("finds them when signing in merged away the row being banned", async () => {
    const slackOnly = await createSlackOnlyUser("U0ADA", async () => ({
      slackName: null,
      avatarUrl: null,
      timeZone: null,
    }));
    const { id } = await upsertUser({ ...profile, slack_id: undefined });
    await upsertUser(profile);
    await setUserBanned(slackOnly, true, "U0ADA");
    expect(await isBanned(id)).toBe(true);
  });
});

describe("endSessions", () => {
  it("ends the sessions they have, but not the next one", async () => {
    const { id, sessionVersion: before } = await upsertUser(profile);
    const user = (v: number) =>
      userFromSessionToken(signSession({ uid: id, v }, "secret"), "secret");
    expect((await user(before))?.id).toBe(id);
    await endSessions(id);
    expect(await user(before)).toBeNull();
    const { sessionVersion: after } = await upsertUser(profile);
    expect((await user(after))?.id).toBe(id);
  });
});

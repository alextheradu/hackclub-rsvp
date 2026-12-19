import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { findSlackUser, publishHome } from "@/lib/slack-home";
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

async function user(
  hcaId: string,
  slackId: string,
  lastLogin: string | null,
): Promise<number> {
  const { rows } = await getPool().query(
    `INSERT INTO users (hca_id, email, slack_id, last_login_at)
     VALUES ($1, $1 || '@example.com', $2, $3) RETURNING id`,
    [hcaId, slackId, lastLogin],
  );
  return Number(rows[0].id);
}

async function org(slug: string, memberId?: number): Promise<number> {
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

async function event(
  orgId: number,
  slug: string,
  title: string,
  parentId: number | null = null,
): Promise<number> {
  const { rows } = await getPool().query(
    `INSERT INTO events (org_id, parent_id, slug, title, starts_at, kind)
     VALUES ($1, $2, $3, $4, now() + interval '7 days', $5) RETURNING id`,
    [orgId, parentId, slug, title, parentId === null ? "ysws" : "irl"],
  );
  return Number(rows[0].id);
}

function fakeSlack() {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  return {
    calls,
    deps: {
      slackApi: async (method: string, body: Record<string, unknown>) => {
        calls.push({ method, body });
        return {};
      },
    },
  };
}

describe("findSlackUser", () => {
  it("picks the most recent login", async () => {
    await user("old", "U0ADA", "2026-11-01T00:00:00Z");
    const newer = await user("new", "U0ADA", "2026-12-01T00:00:00Z");
    expect(await findSlackUser("U0ADA")).toBe(newer);
  });

  it("returns null for an unknown or banned user", async () => {
    expect(await findSlackUser("U0NOPE")).toBeNull();
    const id = await user("a", "U0ADA", "2026-12-01T00:00:00Z");
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      id,
    ]);
    expect(await findSlackUser("U0ADA")).toBeNull();
  });

  it("doesn't fall back to an older account when the newest is banned", async () => {
    await user("old", "U0ADA", "2026-11-01T00:00:00Z");
    const newer = await user("new", "U0ADA", "2026-12-01T00:00:00Z");
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      newer,
    ]);
    expect(await findSlackUser("U0ADA")).toBeNull();
  });
});

describe("publishHome", () => {
  it("publishes the user's top-level events", async () => {
    const me = await user("a", "U0ADA", "2026-12-01T00:00:00Z");
    const mine = await org("mine", me);
    const theirs = await org("theirs");
    const program = await event(mine, "blot", "Blot YSWS");
    await event(mine, "kickoff", "Kickoff Call", program);
    await event(theirs, "other", "Someone Else's Event");

    const slack = fakeSlack();
    await publishHome("U0ADA", slack.deps, "hackclub.rsvp");

    expect(slack.calls).toHaveLength(1);
    expect(slack.calls[0].method).toBe("views.publish");
    expect(slack.calls[0].body.user_id).toBe("U0ADA");
    const view = JSON.stringify(slack.calls[0].body.view);
    expect(view).toContain("Blot YSWS");
    expect(view).not.toContain("Kickoff Call");
    expect(view).not.toContain("Someone Else");
  });

  it("shows the signed-out view to unknown users", async () => {
    const slack = fakeSlack();
    await publishHome("U0NOPE", slack.deps, "hackclub.rsvp");
    expect(slack.calls).toHaveLength(1);
    expect(JSON.stringify(slack.calls[0].body.view)).toContain(
      "/login?returnTo=/dashboard",
    );
  });
});

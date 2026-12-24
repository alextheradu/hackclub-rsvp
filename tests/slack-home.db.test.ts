import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import {
  findSlackUser,
  handleHomeAction,
  HOME_CANCEL_ACTION,
  HOME_PUBLISH_ACTION,
  publishHome,
  recentRsvps,
} from "@/lib/slack-home";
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

  it("ignores someone who only RSVPed from Slack, so they can't make events", async () => {
    await getPool().query(
      "INSERT INTO users (hca_id, slack_id) VALUES ('slack:U0ADA', 'U0ADA')",
    );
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

async function publishedAt(eventId: number): Promise<Date | null> {
  const { rows } = await getPool().query(
    "SELECT published_at FROM events WHERE id = $1",
    [eventId],
  );
  return rows[0].published_at;
}

async function organizerWithDraft() {
  const me = await user("a", "U0ADA", "2026-12-01T00:00:00Z");
  const draft = await event(await org("mine", me), "blot", "Blot YSWS");
  return { me, draft };
}

async function click(slackUserId: string, actionId: string, value: unknown) {
  const slack = fakeSlack();
  await handleHomeAction(slackUserId, actionId, value, "T0TRIGGER", slack.deps);
  return slack;
}

function methods(slack: ReturnType<typeof fakeSlack>): string[] {
  return slack.calls.map((c) => c.method);
}

function popupText(slack: ReturnType<typeof fakeSlack>): string {
  const open = slack.calls.find((c) => c.method === "views.open");
  expect(open?.body.trigger_id).toBe("T0TRIGGER");
  return JSON.stringify(open?.body.view);
}

async function secondEvent(draft: number): Promise<number> {
  const { rows } = await getPool().query(
    "SELECT org_id FROM events WHERE id = $1",
    [draft],
  );
  return event(Number(rows[0].org_id), "two", "Two");
}

describe("handleHomeAction publish", () => {
  it("publishes the event and re-publishes Home", async () => {
    const { draft } = await organizerWithDraft();
    const slack = await click("U0ADA", HOME_PUBLISH_ACTION, String(draft));
    expect(await publishedAt(draft)).not.toBeNull();
    expect(methods(slack)).toEqual(["views.publish"]);
  });

  it("shows no popup when it was already published", async () => {
    const { draft } = await organizerWithDraft();
    await click("U0ADA", HOME_PUBLISH_ACTION, String(draft));
    const again = await click("U0ADA", HOME_PUBLISH_ACTION, String(draft));
    expect(methods(again)).toEqual(["views.publish"]);
  });

  it("ignores a value that isn't an event id", async () => {
    const { draft } = await organizerWithDraft();
    for (const value of ["abc", "-1", "", 42]) {
      const slack = await click("U0ADA", HOME_PUBLISH_ACTION, value);
      expect(methods(slack)).toEqual(["views.publish"]);
    }
    expect(await publishedAt(draft)).toBeNull();
  });

  it("won't publish another org's event, and says why", async () => {
    await organizerWithDraft();
    const other = await event(await org("theirs"), "other", "Not Mine");
    const slack = await click("U0ADA", HOME_PUBLISH_ACTION, String(other));
    expect(await publishedAt(other)).toBeNull();
    expect(methods(slack)).toEqual(["views.open", "views.publish"]);
    expect(popupText(slack)).toContain(
      "You can't publish an event you don't organize.",
    );
  });

  it("only re-publishes the signed-out Home for an unknown Slack user", async () => {
    const { draft } = await organizerWithDraft();
    const slack = await click("U0NOPE", HOME_PUBLISH_ACTION, String(draft));
    expect(await publishedAt(draft)).toBeNull();
    expect(methods(slack)).toEqual(["views.publish"]);
    expect(JSON.stringify(slack.calls[0].body.view)).toContain(
      "/login?returnTo=/dashboard",
    );
  });

  it("won't publish a cancelled event, and says why", async () => {
    const { draft } = await organizerWithDraft();
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [draft],
    );
    const slack = await click("U0ADA", HOME_PUBLISH_ACTION, String(draft));
    expect(await publishedAt(draft)).toBeNull();
    expect(popupText(slack)).toContain("Cancelled events can't be published.");
  });

  it("stops after 10 publishes a minute, like the dashboard", async () => {
    const { draft } = await organizerWithDraft();
    const second = await secondEvent(draft);
    for (let i = 0; i < 10; i++) {
      await click("U0ADA", HOME_PUBLISH_ACTION, String(draft));
    }
    const slack = await click("U0ADA", HOME_PUBLISH_ACTION, String(second));
    expect(await publishedAt(second)).toBeNull();
    expect(popupText(slack)).toContain(
      JSON.stringify(RATE_LIMIT_MESSAGE).slice(1, -1),
    );
  });

  it("skips the popup when Slack sent no trigger_id", async () => {
    await organizerWithDraft();
    const other = await event(await org("theirs"), "other", "Not Mine");
    const slack = fakeSlack();
    await handleHomeAction(
      "U0ADA",
      HOME_PUBLISH_ACTION,
      String(other),
      undefined,
      slack.deps,
    );
    expect(methods(slack)).toEqual(["views.publish"]);
  });
});

async function cancelledAt(eventId: number): Promise<Date | null> {
  const { rows } = await getPool().query(
    "SELECT cancelled_at FROM events WHERE id = $1",
    [eventId],
  );
  return rows[0].cancelled_at;
}

describe("handleHomeAction cancel", () => {
  it("cancels the event and re-publishes Home", async () => {
    const { draft } = await organizerWithDraft();
    const slack = await click("U0ADA", HOME_CANCEL_ACTION, String(draft));
    expect(await cancelledAt(draft)).not.toBeNull();
    expect(methods(slack)).toEqual(["views.publish"]);
  });

  it("won't cancel another org's event, and says why", async () => {
    await organizerWithDraft();
    const other = await event(await org("theirs"), "other", "Not Mine");
    const slack = await click("U0ADA", HOME_CANCEL_ACTION, String(other));
    expect(await cancelledAt(other)).toBeNull();
    expect(popupText(slack)).toContain(
      "You can't cancel an event you don't organize.",
    );
  });

  it("doesn't cancel for an unknown Slack user", async () => {
    const { draft } = await organizerWithDraft();
    const slack = await click("U0NOPE", HOME_CANCEL_ACTION, String(draft));
    expect(await cancelledAt(draft)).toBeNull();
    expect(methods(slack)).toEqual(["views.publish"]);
  });

  it("stops after 10 cancels a minute, like the dashboard", async () => {
    const { draft } = await organizerWithDraft();
    const second = await secondEvent(draft);
    for (let i = 0; i < 10; i++) {
      await click("U0ADA", HOME_CANCEL_ACTION, String(draft));
    }
    const slack = await click("U0ADA", HOME_CANCEL_ACTION, String(second));
    expect(await cancelledAt(second)).toBeNull();
    expect(popupText(slack)).toContain(
      JSON.stringify(RATE_LIMIT_MESSAGE).slice(1, -1),
    );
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

  it("shows who RSVPed most recently", async () => {
    const me = await user("a", "U0ADA", "2026-12-01T00:00:00Z");
    const blot = await event(await org("mine", me), "blot", "Blot YSWS");
    await guestsFor(blot, ["confirmed", "waitlisted"], "g");
    const slack = fakeSlack();
    await publishHome("U0ADA", slack.deps, "hackclub.rsvp");
    expect(JSON.stringify(slack.calls[0].body.view)).toContain(
      "Recent: <@U0G1>, Name g0",
    );
  });

  it("shows what the person is going to, even if they organize nothing", async () => {
    const me = await user("a", "U0ADA", "2026-12-01T00:00:00Z");
    const theirs = await org("theirs");
    const going = await event(theirs, "other", "Someone Else's Event");
    await event(theirs, "skipped", "Not Mine");
    await getPool().query(
      "INSERT INTO rsvps (event_id, user_id, status) VALUES ($1, $2, 'confirmed')",
      [going, me],
    );

    const slack = fakeSlack();
    await publishHome("U0ADA", slack.deps, "hackclub.rsvp");
    const view = JSON.stringify(slack.calls[0].body.view);
    expect(view).toContain("You're going to");
    expect(view).toContain(
      "<https://hackclub.rsvp/other|Someone Else's Event>",
    );
    expect(view).not.toContain("Not Mine");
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

// Guests RSVP a minute apart, oldest first, so "newest" is unambiguous.
async function guestsFor(
  eventId: number,
  statuses: ("confirmed" | "waitlisted" | "cancelled")[],
  prefix: string,
) {
  for (const [i, status] of statuses.entries()) {
    const { rows } = await getPool().query(
      `INSERT INTO users (hca_id, email, name, slack_name, slack_id)
       VALUES ($1, $1 || '@example.com', $2, $3, $4) RETURNING id`,
      [
        `${prefix}${i}`,
        `Name ${prefix}${i}`,
        i === 0 ? null : `${prefix}${i}`,
        i === 0 ? null : `U0${prefix.toUpperCase()}${i}`,
      ],
    );
    await getPool().query(
      `INSERT INTO rsvps (event_id, user_id, status, created_at)
       VALUES ($1, $2, $3, now() - interval '1 hour' + $4 * interval '1 minute')`,
      [eventId, rows[0].id, status, i],
    );
  }
}

describe("recentRsvps", () => {
  it("loads the newest five per event, skipping cancelled RSVPs", async () => {
    const orgId = await org("club");
    const busy = await event(orgId, "busy", "Busy");
    const quiet = await event(orgId, "quiet", "Quiet");
    await guestsFor(
      busy,
      [
        "confirmed",
        "confirmed",
        "waitlisted",
        "confirmed",
        "cancelled",
        "confirmed",
        "confirmed",
      ],
      "b",
    );
    await guestsFor(quiet, ["confirmed"], "q");

    const recent = await recentRsvps([busy, quiet]);
    expect(recent.get(busy)?.map((r) => r.name)).toEqual([
      "b6",
      "b5",
      "b3",
      "b2",
      "b1",
    ]);
    expect(recent.get(busy)?.[0].slackId).toBe("U0B6");
    expect(recent.get(quiet)).toEqual([{ name: "Name q0", slackId: null }]);
  });

  it("returns an empty map when there are no events", async () => {
    expect((await recentRsvps([])).size).toBe(0);
  });
});

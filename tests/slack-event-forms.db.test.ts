import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import type { SlackProfile } from "@/lib/slack";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import {
  openCreateEventModal,
  submitCreateEventView,
} from "@/lib/slack-event-forms";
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

async function organizer(orgName: string) {
  const pool = getPool();
  const user = await pool.query(
    "INSERT INTO users (hca_id, email, name, slack_id, last_login_at) VALUES ('ident!a', 'a@example.com', 'Ada', 'U0ADA', now()) RETURNING id",
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ($1, 'club') RETURNING id",
    [orgName],
  );
  await pool.query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [org.rows[0].id, user.rows[0].id],
  );
  return Number(org.rows[0].id);
}

function fakeSlack(timeZone: string | null = "America/New_York") {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const profiles: string[] = [];
  return {
    calls,
    profiles,
    deps: {
      slackApi: async (method: string, body: Record<string, unknown>) => {
        calls.push({ method, body });
        return {};
      },
      fetchProfile: async (slackId: string): Promise<SlackProfile> => {
        profiles.push(slackId);
        return { avatarUrl: null, slackName: null, timeZone };
      },
    },
  };
}

describe("openCreateEventModal", () => {
  it("opens the create form with the user's orgs and Slack timezone", async () => {
    await organizer("Night Owls");
    const slack = fakeSlack();
    await openCreateEventModal("U0ADA", "T0TRIGGER", slack.deps);
    expect(slack.profiles).toEqual(["U0ADA"]);
    expect(slack.calls).toHaveLength(1);
    const [call] = slack.calls;
    expect(call.method).toBe("views.open");
    expect(call.body.trigger_id).toBe("T0TRIGGER");
    const view = call.body.view as { callback_id: string };
    expect(view.callback_id).toBe("home_create");
    expect(JSON.stringify(view)).toContain("Night Owls");
    expect(JSON.stringify(view)).toContain("America/New_York");
  });

  it("falls back to UTC when Slack has no timezone", async () => {
    await organizer("Night Owls");
    const slack = fakeSlack(null);
    await openCreateEventModal("U0ADA", "T0TRIGGER", slack.deps);
    expect(JSON.stringify(slack.calls[0].body.view)).toContain(
      '"initial_value":"UTC"',
    );
  });

  it("tells a Slack user with no account to sign in first", async () => {
    const slack = fakeSlack();
    await openCreateEventModal("U0NOPE", "T0TRIGGER", slack.deps);
    expect(slack.profiles).toEqual([]);
    expect(slack.calls).toHaveLength(1);
    const view = JSON.stringify(slack.calls[0].body.view);
    expect(view).not.toContain("home_create");
    expect(view).toContain("Sign in at hackclub.rsvp");
  });
});

// The shape Slack posts back for the create form, one entry per block.
function submitted(fields: Record<string, string>, startsAt?: Date) {
  const values: Record<string, { value: Record<string, unknown> }> = {};
  for (const [field, text] of Object.entries(fields)) {
    values[field] = {
      value:
        field === "kind" || field === "org"
          ? { type: "static_select", selected_option: { value: text } }
          : { type: "plain_text_input", value: text },
    };
  }
  if (startsAt) {
    values.startsLocal = {
      value: {
        type: "datetimepicker",
        selected_date_time: startsAt.getTime() / 1000,
      },
    };
  }
  return { state: { values } };
}

const NIGHT = new Date("2027-01-10T23:00:00Z");

describe("submitCreateEventView", () => {
  it("creates a draft in the chosen timezone", async () => {
    const orgId = await organizer("Night Owls");
    const errors = await submitCreateEventView(
      "U0ADA",
      submitted(
        {
          kind: "irl",
          title: "Hack Night",
          timezone: "America/New_York",
          org: String(orgId),
        },
        NIGHT,
      ),
    );
    expect(errors).toBeNull();
    const { rows } = await getPool().query(
      "SELECT org_id, starts_at, timezone, published_at FROM events WHERE slug = 'hack-night'",
    );
    expect(Number(rows[0].org_id)).toBe(orgId);
    expect(rows[0].starts_at.toISOString()).toBe(NIGHT.toISOString());
    expect(rows[0].timezone).toBe("America/New_York");
    expect(rows[0].published_at).toBeNull();
  });

  it("returns the error under the field that failed", async () => {
    const orgId = await organizer("Night Owls");
    const form = submitted(
      { kind: "irl", title: "Hack Night", org: String(orgId) },
      NIGHT,
    );
    await submitCreateEventView("U0ADA", form);
    expect(await submitCreateEventView("U0ADA", form)).toEqual({
      slug: "That URL name is already taken. Try another.",
    });
  });

  it("points at the timezone when it isn't a real one", async () => {
    const orgId = await organizer("Night Owls");
    expect(
      await submitCreateEventView(
        "U0ADA",
        submitted(
          {
            kind: "irl",
            title: "Hack Night",
            timezone: "new york",
            org: String(orgId),
          },
          NIGHT,
        ),
      ),
    ).toEqual({ timezone: "Pick a real timezone, like America/New_York." });
  });

  it("puts an error with no field of its own under the title", async () => {
    const orgId = await organizer("Night Owls");
    for (let i = 0; i < 10; i++) {
      await submitCreateEventView(
        "U0ADA",
        submitted({ kind: "ysws", title: `Program ${i}`, org: String(orgId) }),
      );
    }
    expect(
      await submitCreateEventView(
        "U0ADA",
        submitted({ kind: "ysws", title: "One more", org: String(orgId) }),
      ),
    ).toEqual({ title: RATE_LIMIT_MESSAGE });
  });

  it("tells a Slack user with no account to sign in", async () => {
    const errors = await submitCreateEventView(
      "U0NOPE",
      submitted({ kind: "ysws", title: "Blot" }),
    );
    expect(errors?.title).toContain("Sign in at hackclub.rsvp");
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM events",
    );
    expect(rows[0].n).toBe(0);
  });
});

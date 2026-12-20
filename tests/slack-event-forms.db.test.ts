import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import type { SlackProfile } from "@/lib/slack";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import {
  openCreateEventModal,
  openEditEventModal,
  openMessageModal,
  submitCreateEventView,
  submitEditEventView,
  submitMessageView,
} from "@/lib/slack-event-forms";
import { createRsvp } from "@/lib/rsvps";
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

async function eventIn(orgId: number, cancelled = false) {
  const { rows } = await getPool().query(
    `INSERT INTO events (org_id, slug, title, starts_at, kind, cancelled_at)
     VALUES ($1, 'hack-night', 'Hack Night', '2027-01-10T23:00:00Z', 'irl',
             CASE WHEN $2::boolean THEN now() END)
     RETURNING id`,
    [orgId, cancelled],
  );
  return Number(rows[0].id);
}

function popup(slack: ReturnType<typeof fakeSlack>): string {
  expect(slack.calls).toHaveLength(1);
  expect(slack.calls[0].method).toBe("views.open");
  expect(slack.calls[0].body.trigger_id).toBe("T0TRIGGER");
  return JSON.stringify(slack.calls[0].body.view);
}

describe("openEditEventModal", () => {
  it("opens the edit form for an event you organize", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    const slack = fakeSlack();
    await openEditEventModal("U0ADA", String(eventId), "T0TRIGGER", slack.deps);
    const view = popup(slack);
    expect(view).toContain('"callback_id":"home_edit"');
    expect(view).toContain(`"private_metadata":"${eventId}"`);
    expect(view).toContain("Hack Night");
  });

  it("won't open another org's event, a missing one or a junk id", async () => {
    await organizer("Night Owls");
    const { rows } = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Theirs', 'theirs') RETURNING id",
    );
    const theirs = await eventIn(Number(rows[0].id));
    for (const value of [String(theirs), String(theirs + 1000), "abc"]) {
      const slack = fakeSlack();
      await openEditEventModal("U0ADA", value, "T0TRIGGER", slack.deps);
      const view = popup(slack);
      expect(view).not.toContain("home_edit");
      expect(view).toContain("You can't edit an event you don't organize.");
    }
  });

  it("won't open a cancelled event", async () => {
    const eventId = await eventIn(await organizer("Night Owls"), true);
    const slack = fakeSlack();
    await openEditEventModal("U0ADA", String(eventId), "T0TRIGGER", slack.deps);
    expect(popup(slack)).toContain("Cancelled events can't be edited.");
  });

  it("tells a Slack user with no account to sign in", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    const slack = fakeSlack();
    await openEditEventModal(
      "U0NOPE",
      String(eventId),
      "T0TRIGGER",
      slack.deps,
    );
    expect(popup(slack)).toContain("Sign in at hackclub.rsvp");
  });
});

function editSubmit(eventId: unknown, fields: Record<string, string | null>) {
  const values: Record<string, { value: Record<string, unknown> }> = {};
  for (const [field, text] of Object.entries(fields)) {
    values[field] = { value: { type: "plain_text_input", value: text } };
  }
  return { private_metadata: String(eventId), state: { values } };
}

async function rsvps(eventId: number, count: number) {
  for (let i = 0; i < count; i++) {
    const { rows } = await getPool().query(
      "INSERT INTO users (hca_id, email) VALUES ($1, $1 || '@example.com') RETURNING id",
      [`guest${i}`],
    );
    const result = await createRsvp(eventId, Number(rows[0].id));
    if ("error" in result) throw new Error(result.error);
  }
}

async function titleOf(eventId: number): Promise<string> {
  const { rows } = await getPool().query(
    "SELECT title FROM events WHERE id = $1",
    [eventId],
  );
  return rows[0].title;
}

describe("submitEditEventView", () => {
  it("saves the changes", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    expect(
      await submitEditEventView(
        "U0ADA",
        editSubmit(eventId, { title: "Renamed", capacity: "50" }),
      ),
    ).toEqual({ ok: true, saved: "Saved." });
    const { rows } = await getPool().query(
      "SELECT title, capacity, location_display FROM events WHERE id = $1",
      [eventId],
    );
    expect(rows[0]).toMatchObject({ title: "Renamed", capacity: 50 });
  });

  it("says when raising capacity moved people off the waitlist", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    await getPool().query(
      "UPDATE events SET capacity = 1, published_at = now() WHERE id = $1",
      [eventId],
    );
    await rsvps(eventId, 2);
    expect(
      await submitEditEventView(
        "U0ADA",
        editSubmit(eventId, { capacity: "2" }),
      ),
    ).toEqual({
      ok: true,
      saved: "Saved. 1 person moved off the waitlist and got an email.",
    });
  });

  it("returns an error under the field that failed", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    const result = await submitEditEventView(
      "U0ADA",
      editSubmit(eventId, { capacity: "lots" }),
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && Object.keys(result.errors)).toEqual(["capacity"]);
    expect(await titleOf(eventId)).toBe("Hack Night");
  });

  it("won't save another org's event named in private_metadata", async () => {
    await organizer("Night Owls");
    const { rows } = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Theirs', 'theirs') RETURNING id",
    );
    const theirs = await eventIn(Number(rows[0].id));
    for (const id of [theirs, "abc"]) {
      expect(
        await submitEditEventView(
          "U0ADA",
          editSubmit(id, { title: "Mine now" }),
        ),
      ).toEqual({
        ok: false,
        errors: { title: "You can't edit an event you don't organize." },
      });
    }
    expect(await titleOf(theirs)).toBe("Hack Night");
  });

  it("puts an error with no field of its own under the title", async () => {
    const eventId = await eventIn(await organizer("Night Owls"), true);
    expect(
      await submitEditEventView("U0ADA", editSubmit(eventId, { title: "X" })),
    ).toEqual({
      ok: false,
      errors: { title: "Cancelled events can't be edited." },
    });
  });

  it("tells a Slack user with no account to sign in", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    const result = await submitEditEventView(
      "U0NOPE",
      editSubmit(eventId, { title: "X" }),
    );
    expect(!result.ok && result.errors.title).toContain(
      "Sign in at hackclub.rsvp",
    );
    expect(await titleOf(eventId)).toBe("Hack Night");
  });
});

describe("openMessageModal", () => {
  it("opens the message form saying how many people it goes to", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    await getPool().query(
      "UPDATE events SET published_at = now() WHERE id = $1",
      [eventId],
    );
    await rsvps(eventId, 2);
    const slack = fakeSlack();
    await openMessageModal("U0ADA", String(eventId), "T0TRIGGER", slack.deps);
    const view = popup(slack);
    expect(view).toContain('"callback_id":"home_message"');
    expect(view).toContain(`"private_metadata":"${eventId}"`);
    expect(view).toContain("Goes to 2 people by email");
  });

  it("won't open for another org's event or a junk id", async () => {
    await organizer("Night Owls");
    const { rows } = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Theirs', 'theirs') RETURNING id",
    );
    const theirs = await eventIn(Number(rows[0].id));
    for (const value of [String(theirs), "abc"]) {
      const slack = fakeSlack();
      await openMessageModal("U0ADA", value, "T0TRIGGER", slack.deps);
      const view = popup(slack);
      expect(view).not.toContain("home_message");
      expect(view).toContain(
        "You can't message attendees of an event you don't organize.",
      );
    }
  });

  it("won't open for a cancelled event", async () => {
    const eventId = await eventIn(await organizer("Night Owls"), true);
    const slack = fakeSlack();
    await openMessageModal("U0ADA", String(eventId), "T0TRIGGER", slack.deps);
    expect(popup(slack)).toContain("This event is cancelled.");
  });

  it("tells a Slack user with no account to sign in", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    const slack = fakeSlack();
    await openMessageModal("U0NOPE", String(eventId), "T0TRIGGER", slack.deps);
    expect(popup(slack)).toContain("Sign in at hackclub.rsvp");
  });
});

function messageSubmit(eventId: unknown, message: string | null) {
  return {
    private_metadata: String(eventId),
    state: {
      values: {
        message: { value: { type: "plain_text_input", value: message } },
      },
    },
  };
}

async function queuedMessages(): Promise<number> {
  const { rows } = await getPool().query(
    "SELECT count(*)::int AS n FROM outbox WHERE kind = 'event_broadcast'",
  );
  return rows[0].n;
}

describe("submitMessageView", () => {
  it("queues the message and says how many people get it", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    await getPool().query(
      "UPDATE events SET published_at = now() WHERE id = $1",
      [eventId],
    );
    await rsvps(eventId, 2);
    expect(
      await submitMessageView("U0ADA", messageSubmit(eventId, "Doors at 6")),
    ).toEqual({ ok: true, done: "Sending to 2 people." });
    expect(await queuedMessages()).toBe(4);
  });

  it("puts an error under the message box", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    expect(
      await submitMessageView("U0ADA", messageSubmit(eventId, null)),
    ).toEqual({ ok: false, errors: { message: "Write a message first." } });
  });

  it("won't send for another org's event or a junk id", async () => {
    await organizer("Night Owls");
    const { rows } = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Theirs', 'theirs') RETURNING id",
    );
    const theirs = await eventIn(Number(rows[0].id));
    await getPool().query(
      "UPDATE events SET published_at = now() WHERE id = $1",
      [theirs],
    );
    await rsvps(theirs, 1);
    for (const id of [theirs, "abc"]) {
      expect(await submitMessageView("U0ADA", messageSubmit(id, "Hi"))).toEqual(
        { ok: false, errors: { message: "Event not found." } },
      );
    }
    expect(await queuedMessages()).toBe(0);
  });

  it("tells a Slack user with no account to sign in", async () => {
    const eventId = await eventIn(await organizer("Night Owls"));
    const result = await submitMessageView(
      "U0NOPE",
      messageSubmit(eventId, "Hi"),
    );
    expect(!result.ok && result.errors.message).toContain(
      "Sign in at hackclub.rsvp",
    );
    expect(await queuedMessages()).toBe(0);
  });
});

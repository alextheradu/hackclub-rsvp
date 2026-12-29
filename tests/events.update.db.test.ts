import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  cancelEvent,
  copySetup,
  getEventBySlug,
  updateEvent,
  updateEventQuestions,
  updateEventTheme,
  type EventChanges,
} from "@/lib/events";
import type { Question } from "@/lib/questions";
import { DEFAULT_THEME } from "@/lib/theme";
import { cancelRsvp, createRsvp } from "@/lib/rsvps";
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

const STARTS = new Date("2030-06-01T18:00:00Z");

async function makeUser(handle: string): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle],
  );
  return Number(rows[0].id);
}

async function setup(capacity: number | null = null) {
  const organizer = await makeUser("organizer");
  const outsider = await makeUser("outsider");
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const orgId = Number(org.rows[0].id);
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [orgId, organizer],
  );
  const event = await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity)
     VALUES (now(), $1, 'my-event', 'My Event', $2, 'ysws', $3) RETURNING id`,
    [orgId, STARTS, capacity],
  );
  return { organizer, outsider, eventId: Number(event.rows[0].id) };
}

function changes(overrides: Partial<EventChanges> = {}): EventChanges {
  return {
    title: "Renamed Event",
    description: "New description",
    startsAt: STARTS,
    endsAt: new Date("2030-06-01T21:00:00Z"),
    timezone: "America/New_York",
    capacity: null,
    website: "https://example.com",
    onlineUrl: null,
    locationDisplay: null,
    slackChannelId: null,
    ...overrides,
  };
}

async function eventRow(eventId: number) {
  const { rows } = await getPool().query("SELECT * FROM events WHERE id = $1", [
    eventId,
  ]);
  return rows[0];
}

async function statusOf(eventId: number, userId: number): Promise<string> {
  const { rows } = await getPool().query(
    "SELECT status FROM rsvps WHERE event_id = $1 AND user_id = $2",
    [eventId, userId],
  );
  return rows[0].status;
}

async function promotionEmails(): Promise<number> {
  const { rows } = await getPool().query(
    "SELECT count(*)::int AS n FROM outbox WHERE kind = 'waitlist_promoted' AND channel = 'email'",
  );
  return rows[0].n;
}

async function rsvpUsers(eventId: number, count: number): Promise<number[]> {
  const users: number[] = [];
  for (let i = 0; i < count; i++) {
    const user = await makeUser(`guest${i}`);
    await createRsvp(eventId, user);
    users.push(user);
  }
  return users;
}

describe("updateEvent", () => {
  it("saves every editable field for an org member", async () => {
    const { organizer, eventId } = await setup();

    expect(
      await updateEvent(
        organizer,
        eventId,
        changes({ title: "  Renamed Event  " }),
      ),
    ).toEqual({
      ok: true,
      promoted: 0,
      invited: 0,
    });

    const row = await eventRow(eventId);
    expect(row.title).toBe("Renamed Event");
    expect(row.description).toBe("New description");
    expect(row.ends_at).toEqual(new Date("2030-06-01T21:00:00Z"));
    expect(row.timezone).toBe("America/New_York");
    expect(row.website).toBe("https://example.com");
    expect(row.slug).toBe("my-event");
    expect(row.kind).toBe("ysws");
  });

  it("rejects someone outside the event's org and changes nothing", async () => {
    const { outsider, eventId } = await setup();
    expect(await updateEvent(outsider, eventId, changes())).toEqual({
      ok: false,
      reason: "not_member",
    });
    expect((await eventRow(eventId)).title).toBe("My Event");
  });

  it("returns not_member for an event that does not exist", async () => {
    const { organizer } = await setup();
    expect(await updateEvent(organizer, 999999, changes())).toEqual({
      ok: false,
      reason: "not_member",
    });
  });

  it("saves, keeps and clears the RSVP dates", async () => {
    const { organizer, eventId } = await setup();
    const opens = new Date("2030-05-01T00:00:00Z");
    const closes = new Date("2030-05-20T00:00:00Z");
    const dates = async () => {
      const row = await eventRow(eventId);
      return [row.rsvps_open_at, row.rsvps_close_at];
    };
    await updateEvent(
      organizer,
      eventId,
      changes({ rsvpsOpenAt: opens, rsvpsCloseAt: closes }),
    );
    expect(await dates()).toEqual([opens, closes]);
    // Left out means unchanged, null means cleared.
    await updateEvent(organizer, eventId, changes());
    expect(await dates()).toEqual([opens, closes]);
    await updateEvent(organizer, eventId, changes({ rsvpsOpenAt: null }));
    expect(await dates()).toEqual([null, closes]);
  });

  it("rejects a blank title", async () => {
    const { organizer, eventId } = await setup();
    expect(
      await updateEvent(organizer, eventId, changes({ title: "   " })),
    ).toEqual({
      ok: false,
      reason: "title",
    });
  });

  it("rejects an end time that is not after the start", async () => {
    const { organizer, eventId } = await setup();
    expect(
      await updateEvent(organizer, eventId, changes({ endsAt: STARTS })),
    ).toEqual({
      ok: false,
      reason: "dates",
    });
  });

  it("refuses to edit a cancelled event", async () => {
    const { organizer, eventId } = await setup();
    await cancelEvent(organizer, eventId);
    expect(await updateEvent(organizer, eventId, changes())).toEqual({
      ok: false,
      reason: "cancelled",
    });
    expect((await eventRow(eventId)).title).toBe("My Event");
  });

  it("rejects a capacity below the confirmed count and leaves everyone in place", async () => {
    const { organizer, eventId } = await setup(3);
    const users = await rsvpUsers(eventId, 3);

    expect(
      await updateEvent(organizer, eventId, changes({ capacity: 2 })),
    ).toEqual({
      ok: false,
      reason: "capacity",
      confirmedCount: 3,
    });
    expect((await eventRow(eventId)).capacity).toBe(3);
    for (const user of users)
      expect(await statusOf(eventId, user)).toBe("confirmed");
  });

  it("allows lowering capacity to exactly the confirmed count", async () => {
    const { organizer, eventId } = await setup(5);
    await rsvpUsers(eventId, 2);

    expect(
      await updateEvent(organizer, eventId, changes({ capacity: 2 })),
    ).toEqual({
      ok: true,
      promoted: 0,
      invited: 0,
    });
    expect((await eventRow(eventId)).capacity).toBe(2);
  });

  it("promotes the waitlist in signup order when capacity goes up", async () => {
    const { organizer, eventId } = await setup(1);
    const [first, second, third, fourth] = await rsvpUsers(eventId, 4);

    expect(
      await updateEvent(organizer, eventId, changes({ capacity: 3 })),
    ).toEqual({
      ok: true,
      promoted: 2,
      invited: 0,
    });

    expect(await statusOf(eventId, first)).toBe("confirmed");
    expect(await statusOf(eventId, second)).toBe("confirmed");
    expect(await statusOf(eventId, third)).toBe("confirmed");
    expect(await statusOf(eventId, fourth)).toBe("waitlisted");
    expect(await promotionEmails()).toBe(2);
  });

  it("promotes everyone when the capacity limit is removed", async () => {
    const { organizer, eventId } = await setup(1);
    const users = await rsvpUsers(eventId, 3);

    expect(
      await updateEvent(organizer, eventId, changes({ capacity: null })),
    ).toEqual({
      ok: true,
      promoted: 2,
      invited: 0,
    });
    for (const user of users)
      expect(await statusOf(eventId, user)).toBe("confirmed");
    expect(await promotionEmails()).toBe(2);
  });

  it("does not promote anyone when capacity is unchanged", async () => {
    const { organizer, eventId } = await setup(1);
    const [, waiting] = await rsvpUsers(eventId, 2);

    expect(
      await updateEvent(organizer, eventId, changes({ capacity: 1 })),
    ).toEqual({
      ok: true,
      promoted: 0,
      invited: 0,
    });
    expect(await statusOf(eventId, waiting)).toBe("waitlisted");
    expect(await promotionEmails()).toBe(0);
  });
});

describe("updateEvent Slack channel", () => {
  async function linkedUser(handle: string): Promise<number> {
    const id = await makeUser(handle);
    await getPool().query("UPDATE users SET slack_id = $1 WHERE id = $2", [
      `U0${handle.toUpperCase().padEnd(7, "X")}`,
      id,
    ]);
    return id;
  }

  async function channelInvites(): Promise<string[]> {
    const { rows } = await getPool().query(
      "SELECT dedupe_key FROM outbox WHERE kind = 'channel_invite' ORDER BY id",
    );
    return rows.map((r) => r.dedupe_key);
  }

  it("saves the channel and invites people who RSVP'd before it was set", async () => {
    const { organizer, eventId } = await setup();
    const ada = await linkedUser("ada");
    const grace = await linkedUser("grace");
    await createRsvp(eventId, ada);
    await createRsvp(eventId, grace);
    expect(await channelInvites()).toEqual([]);

    const result = await updateEvent(
      organizer,
      eventId,
      changes({ slackChannelId: "C0EVENT01" }),
    );
    expect(result).toEqual({ ok: true, promoted: 0, invited: 2 });
    expect((await eventRow(eventId)).slack_channel_id).toBe("C0EVENT01");
    expect(await channelInvites()).toHaveLength(2);
  });

  it("does not invite again on later saves with the same channel", async () => {
    const { organizer, eventId } = await setup();
    await createRsvp(eventId, await linkedUser("ada"));
    await updateEvent(
      organizer,
      eventId,
      changes({ slackChannelId: "C0EVENT01" }),
    );
    const again = await updateEvent(
      organizer,
      eventId,
      changes({ slackChannelId: "C0EVENT01" }),
    );
    expect(again).toMatchObject({ ok: true, invited: 0 });
    expect(await channelInvites()).toHaveLength(1);
  });

  it("invites everyone to a new channel when it changes", async () => {
    const { organizer, eventId } = await setup();
    await createRsvp(eventId, await linkedUser("ada"));
    await updateEvent(
      organizer,
      eventId,
      changes({ slackChannelId: "C0EVENT01" }),
    );
    const moved = await updateEvent(
      organizer,
      eventId,
      changes({ slackChannelId: "C0EVENT02" }),
    );
    expect(moved).toMatchObject({ ok: true, invited: 1 });
  });

  it("clears the channel without queueing anything", async () => {
    const { organizer, eventId } = await setup();
    await createRsvp(eventId, await linkedUser("ada"));
    const result = await updateEvent(
      organizer,
      eventId,
      changes({ slackChannelId: null }),
    );
    expect(result).toMatchObject({ ok: true, invited: 0 });
    expect((await eventRow(eventId)).slack_channel_id).toBeNull();
    expect(await channelInvites()).toEqual([]);
  });
});

describe("updateEvent verification", () => {
  it("leaves requires_verification alone unless it is passed", async () => {
    const { organizer, eventId } = await setup();
    await updateEvent(
      organizer,
      eventId,
      changes({ requiresVerification: true }),
    );
    expect((await eventRow(eventId)).requires_verification).toBe(true);

    await updateEvent(organizer, eventId, changes());
    expect((await eventRow(eventId)).requires_verification).toBe(true);

    await updateEvent(
      organizer,
      eventId,
      changes({ requiresVerification: false }),
    );
    expect((await eventRow(eventId)).requires_verification).toBe(false);
  });
});

describe("updateEvent RSVP-here-first setting", () => {
  it("leaves subs_require_parent alone unless it is passed", async () => {
    const { organizer, eventId } = await setup();
    const flag = async () => (await eventRow(eventId)).subs_require_parent;
    expect(await flag()).toBe(false);

    await updateEvent(organizer, eventId, changes({ subsRequireParent: true }));
    expect(await flag()).toBe(true);
    await updateEvent(organizer, eventId, changes());
    expect(await flag()).toBe(true);

    await updateEvent(
      organizer,
      eventId,
      changes({ subsRequireParent: false }),
    );
    expect(await flag()).toBe(false);
  });
});

describe("updateEventTheme", () => {
  const theme = {
    ...DEFAULT_THEME,
    accent: "#338eda",
    mode: "light" as const,
    font: "serif" as const,
    buttonLabel: "Count me in",
    showCount: false,
  };

  it("starts on the default theme", async () => {
    await setup();
    expect((await getEventBySlug("my-event"))?.theme).toEqual(DEFAULT_THEME);
  });

  it("saves the theme for an org member", async () => {
    const { organizer, eventId } = await setup();
    expect(await updateEventTheme(organizer, eventId, theme)).toBe("ok");
    expect((await getEventBySlug("my-event"))?.theme).toEqual(theme);
  });

  it("rejects someone outside the org and changes nothing", async () => {
    const { outsider, eventId } = await setup();
    expect(await updateEventTheme(outsider, eventId, theme)).toBe("not_member");
    expect((await eventRow(eventId)).theme).toEqual({});
  });

  it("falls back to defaults for junk already in the row", async () => {
    const { eventId } = await setup();
    await getPool().query(
      `UPDATE events SET theme = '{"accent":"</style>","mode":"neon"}' WHERE id = $1`,
      [eventId],
    );
    expect((await getEventBySlug("my-event"))?.theme).toEqual(DEFAULT_THEME);
  });
});

describe("updateEvent change notices", () => {
  async function changeJobs() {
    const { rows } = await getPool().query(
      `SELECT channel, (payload->>'rsvpId')::int AS rsvp_id, attempts,
              run_after > now() + interval '9 minutes' AS delayed
       FROM outbox WHERE kind = 'event_changed' ORDER BY id`,
    );
    return rows;
  }

  // Saves once so the event row matches changes(), then clears the outbox.
  async function settled(capacity: number | null = null) {
    const ctx = await setup(capacity);
    await updateEvent(ctx.organizer, ctx.eventId, changes({ capacity }));
    await getPool().query("DELETE FROM outbox");
    return ctx;
  }

  it("says when guests have had enough for today, and only counts real notices", async () => {
    const { organizer, eventId } = await setup();
    const move = (n: number) =>
      updateEvent(
        organizer,
        eventId,
        changes({ locationDisplay: `Room ${n}` }),
      );
    // With nobody going there is nobody to tell, so this costs nothing.
    for (let n = 0; n < 8; n++) await move(n);
    const { rowCount } = await getPool().query(
      "SELECT 1 FROM rate_limits WHERE key LIKE 'event-changed:%'",
    );
    expect(rowCount).toBe(0);

    await createRsvp(eventId, await makeUser("guest"));
    expect(await move(10)).not.toHaveProperty("unannounced");
    const day = Math.floor(Date.now() / 86400000) * 86400000;
    for (const start of [day, day + 86400000])
      await getPool().query(
        `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 6)
         ON CONFLICT (key, window_start) DO UPDATE SET count = 6`,
        [`event-changed:${eventId}`, new Date(start)],
      );
    // The one still waiting takes this change with it.
    expect(await move(11)).not.toHaveProperty("unannounced");
    await getPool().query(
      "UPDATE outbox SET attempts = 1 WHERE kind = 'event_changed'",
    );
    expect(await move(12)).toMatchObject({ ok: true, unannounced: true });
  });

  it("sends nothing when only the title or description changes", async () => {
    const { organizer, eventId } = await settled();
    await rsvpUsers(eventId, 2);
    await getPool().query("DELETE FROM outbox");

    await updateEvent(
      organizer,
      eventId,
      changes({ title: "Another Name", description: "Other words" }),
    );

    expect(await changeJobs()).toEqual([]);
  });

  it("queues a delayed email and Slack notice for confirmed and waitlisted people", async () => {
    const { organizer, eventId } = await settled(1);
    const [confirmed, waitlisted, leaver] = await rsvpUsers(eventId, 3);
    await cancelRsvp(eventId, leaver);
    expect(await statusOf(eventId, confirmed)).toBe("confirmed");
    expect(await statusOf(eventId, waitlisted)).toBe("waitlisted");
    await getPool().query("DELETE FROM outbox");

    await updateEvent(
      organizer,
      eventId,
      changes({ capacity: 1, locationDisplay: "Gym" }),
    );

    const jobs = await changeJobs();
    expect(jobs).toHaveLength(4);
    expect(new Set(jobs.map((j) => j.channel))).toEqual(
      new Set(["email", "slack"]),
    );
    expect(jobs.every((j) => j.delayed)).toBe(true);
    const { rows } = await getPool().query(
      "SELECT id FROM rsvps WHERE event_id = $1 AND user_id = $2",
      [eventId, leaver],
    );
    expect(jobs.map((j) => j.rsvp_id)).not.toContain(Number(rows[0].id));
  });

  it("folds a burst of edits into one notice per person and channel", async () => {
    const { organizer, eventId } = await settled();
    await rsvpUsers(eventId, 1);
    await getPool().query("DELETE FROM outbox");

    await updateEvent(organizer, eventId, changes({ locationDisplay: "Gym" }));
    await getPool().query(
      "UPDATE outbox SET run_after = now() WHERE kind = 'event_changed'",
    );
    await updateEvent(organizer, eventId, changes({ locationDisplay: "Hall" }));

    const jobs = await changeJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs.every((j) => j.delayed)).toBe(true);
  });

  it("queues a fresh notice once the earlier one has been picked up", async () => {
    const { organizer, eventId } = await settled();
    await rsvpUsers(eventId, 1);
    await getPool().query("DELETE FROM outbox");

    await updateEvent(organizer, eventId, changes({ locationDisplay: "Gym" }));
    await getPool().query(
      "UPDATE outbox SET attempts = 1 WHERE kind = 'event_changed'",
    );
    await updateEvent(organizer, eventId, changes({ locationDisplay: "Hall" }));

    expect(await changeJobs()).toHaveLength(4);
  });
});

describe("updateEvent feedback setting", () => {
  it("turns feedback on and off, and leaves it alone when omitted", async () => {
    const { organizer, eventId } = await setup();
    expect((await eventRow(eventId)).feedback_enabled).toBe(false);

    await updateEvent(organizer, eventId, changes({ feedbackEnabled: true }));
    expect((await eventRow(eventId)).feedback_enabled).toBe(true);

    await updateEvent(organizer, eventId, changes());
    expect((await eventRow(eventId)).feedback_enabled).toBe(true);

    await updateEvent(organizer, eventId, changes({ feedbackEnabled: false }));
    expect((await eventRow(eventId)).feedback_enabled).toBe(false);
  });
});

describe("updateEvent public list setting", () => {
  it("lists and unlists, and leaves it alone when omitted", async () => {
    const { organizer, outsider, eventId } = await setup();
    const listed = async () => (await getEventBySlug("my-event"))?.listed;
    expect(await listed()).toBe(false);

    await updateEvent(outsider, eventId, changes({ listed: true }));
    expect(await listed()).toBe(false);

    await updateEvent(organizer, eventId, changes({ listed: true }));
    expect(await listed()).toBe(true);

    await updateEvent(organizer, eventId, changes());
    expect(await listed()).toBe(true);

    await updateEvent(organizer, eventId, changes({ listed: false }));
    expect(await listed()).toBe(false);
  });
});

describe("updateEventQuestions", () => {
  const questions: Question[] = [
    { id: "gh", label: "GitHub", type: "text", required: true, options: [] },
    {
      id: "size",
      label: "Shirt size",
      type: "select",
      required: false,
      options: ["S", "M"],
    },
  ];

  it("starts with no questions", async () => {
    await setup();
    expect((await getEventBySlug("my-event"))?.questions).toEqual([]);
  });

  it("saves the questions for an org member", async () => {
    const { organizer, eventId } = await setup();
    expect(await updateEventQuestions(organizer, eventId, questions)).toBe(
      "ok",
    );
    expect((await getEventBySlug("my-event"))?.questions).toEqual(questions);
  });

  it("rejects someone outside the org and changes nothing", async () => {
    const { outsider, eventId } = await setup();
    expect(await updateEventQuestions(outsider, eventId, questions)).toBe(
      "not_member",
    );
    expect((await eventRow(eventId)).questions).toEqual([]);
  });
});

describe("copySetup", () => {
  // A second event in another org the organizer belongs to, set up differently
  // from my-event in every way copySetup should leave alone.
  async function twoEvents() {
    const { organizer, outsider, eventId: from } = await setup(5);
    await getPool().query(
      `UPDATE events SET theme = '{"accent":"#33d6a6","buttonLabel":"I am in"}',
         questions = '[{"id":"gh","label":"GitHub","type":"text"}]',
         requires_verification = true, feedback_enabled = true,
         slack_channel_id = 'C0OLD', logo_key = 'logos/old.png', font_key = 'fonts/old.woff2',
         rsvps_close_at = '2030-05-01T00:00:00Z', subs_require_parent = true,
         listed = true
       WHERE id = $1`,
      [from],
    );
    const { rows: orgs } = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Other', 'other') RETURNING id",
    );
    await getPool().query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [orgs[0].id, organizer],
    );
    const { rows } = await getPool().query(
      `INSERT INTO events (org_id, slug, title, starts_at, kind)
       VALUES ($1, 'the-copy', 'The Copy', '2031-01-01T00:00:00Z', 'irl') RETURNING id`,
      [orgs[0].id],
    );
    return { organizer, outsider, from, to: Number(rows[0].id) };
  }

  it("copies the design, questions, verified-only and feedback, and nothing else", async () => {
    const { organizer, from, to } = await twoEvents();
    const source = await eventRow(from);
    const before = await eventRow(to);
    expect(await copySetup(organizer, from, to)).toBe("ok");
    expect(await eventRow(to)).toEqual({
      ...before,
      theme: source.theme,
      questions: source.questions,
      requires_verification: true,
      feedback_enabled: true,
    });
    expect(await eventRow(from)).toEqual(source);
  });

  it("needs both events to be theirs", async () => {
    const { outsider, from, to } = await twoEvents();
    const before = await eventRow(to);
    const orgOf = async (id: number) => (await eventRow(id)).org_id;
    for (const theirs of [from, to]) {
      await getPool().query("DELETE FROM org_members WHERE user_id = $1", [
        outsider,
      ]);
      await getPool().query(
        "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
        [await orgOf(theirs), outsider],
      );
      expect(await copySetup(outsider, from, to)).toBe("not_member");
      expect(await eventRow(to)).toEqual(before);
    }
  });
});

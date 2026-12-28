import { resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closePool, getPool } from "@/lib/db";
import { eventFormValues } from "@/lib/event-form";
import { updateEventFromValues } from "@/lib/event-update";
import { getEventBySlug } from "@/lib/events";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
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

async function makeUser(handle: string): Promise<number> {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [`ident!${handle}`, `${handle}@example.com`, handle],
  );
  return Number(rows[0].id);
}

async function setup(capacity: number | null = null) {
  const organizer = await makeUser("organizer");
  const org = await getPool().query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  await getPool().query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [org.rows[0].id, organizer],
  );
  await getPool().query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity, timezone)
     VALUES (now(), $1, 'my-event', 'My Event', '2030-06-01T18:00:00Z', 'ysws', $2, 'UTC')`,
    [org.rows[0].id, capacity],
  );
  const event = (await getEventBySlug("my-event"))!;
  return { organizer, event };
}

async function rsvp(eventId: number, handle: string) {
  const result = await createRsvp(eventId, await makeUser(handle));
  if ("error" in result) throw new Error(result.error);
}

describe("updateEventFromValues", () => {
  it("saves the changes and says so", async () => {
    const { organizer, event } = await setup();
    const result = await updateEventFromValues(organizer, event, {
      ...eventFormValues(event),
      title: "Renamed",
    });
    expect(result).toEqual({ ok: true, saved: "Saved." });
    expect((await getEventBySlug("my-event"))?.title).toBe("Renamed");
  });

  it("says when raising capacity moved people off the waitlist", async () => {
    const { organizer, event } = await setup(1);
    await rsvp(event.id, "a");
    await rsvp(event.id, "b");
    const result = await updateEventFromValues(organizer, event, {
      ...eventFormValues(event),
      capacity: "2",
    });
    expect(result).toEqual({
      ok: true,
      saved: "Saved. 1 person moved off the waitlist and got an email.",
    });
  });

  it("won't lower capacity below the people already going", async () => {
    const { organizer, event } = await setup();
    await rsvp(event.id, "a");
    await rsvp(event.id, "b");
    expect(
      await updateEventFromValues(organizer, event, {
        ...eventFormValues(event),
        capacity: "1",
      }),
    ).toEqual({
      ok: false,
      error: "2 people are already going, so capacity can't be lower than 2.",
      field: "capacity",
    });
  });

  it("returns form errors with their field", async () => {
    const { organizer, event } = await setup();
    expect(
      await updateEventFromValues(organizer, event, {
        ...eventFormValues(event),
        title: "",
      }),
    ).toEqual({ ok: false, error: "Give the event a title.", field: "title" });
  });

  it("refuses someone who doesn't organize the event", async () => {
    const { event } = await setup();
    const outsider = await makeUser("outsider");
    expect(
      await updateEventFromValues(outsider, event, eventFormValues(event)),
    ).toEqual({
      ok: false,
      error: "Event not found.",
    });
    // Nor does a draft's saved date show through what the form complains about.
    await getPool().query("UPDATE events SET published_at = NULL");
    for (const endsLocal of ["2029-01-01T00:00", "2031-01-01T00:00"])
      expect(
        await updateEventFromValues(outsider, event, {
          ...eventFormValues(event),
          endsLocal,
        }),
      ).toEqual({ ok: false, error: "Event not found." });
  });

  it("won't point an event at a private channel the organizer isn't in", async () => {
    const { organizer, event } = await setup();
    vi.stubEnv("SLACK_BOT_TOKEN", "test");
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        String(url).endsWith("conversations.info")
          ? { ok: true, channel: { is_member: true, is_private: true } }
          : { ok: true, members: ["U0SOMEONE"] },
      ),
    );
    const save = () =>
      updateEventFromValues(organizer, event, {
        ...eventFormValues(event),
        slackChannel: "C0123ABCD",
      });
    expect(await save()).toMatchObject({ ok: false, field: "slackChannel" });
    await getPool().query("UPDATE users SET slack_id = 'U0SOMEONE'");
    expect(await save()).toMatchObject({ ok: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("stops after 30 saves a minute, like before", async () => {
    const { organizer, event } = await setup();
    // 31 real saves can straddle a minute and land in a fresh window, so
    // fill this minute's and the next one's counters instead.
    const minute = Math.floor(Date.now() / 60000) * 60000;
    for (const start of [minute, minute + 60000]) {
      await getPool().query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 30)",
        [`update-event:user:${organizer}`, new Date(start)],
      );
    }
    const values = eventFormValues(event);
    expect(await updateEventFromValues(organizer, event, values)).toEqual({
      ok: false,
      error: RATE_LIMIT_MESSAGE,
    });
  });
});

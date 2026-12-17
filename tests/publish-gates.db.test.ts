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
import { GET as getEvent } from "@/app/api/v1/events/[slug]/route";
import { GET as getSubIcs } from "@/app/e/[slug]/[sub]/calendar.ics/route";
import { GET as getIcs } from "@/app/e/[slug]/calendar.ics/route";
import { closePool, getPool } from "@/lib/db";
import { createEvent, createOrg, publishEvent } from "@/lib/events";
import {
  type ChatUnfurl,
  type LinkSharedEvent,
  unfurlLinks,
} from "@/lib/slack-links";
import { upsertUser } from "@/lib/users";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const ROOT = "hackclub.rsvp";
const EVENT = { params: Promise.resolve({ slug: "my-event" }) };

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

// Also clears rate_limits, so every test starts under the per-IP limits.
beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await closePool();
});

// A draft event at /my-event and a function that publishes it.
async function setup() {
  const { id: organizer } = await upsertUser({
    sub: "ident!organizer",
    email: "organizer@example.com",
  });
  const org = await createOrg(organizer, { name: "Club", slug: "club" });
  if (!org.ok) throw new Error(`org setup failed: ${org.reason}`);
  const event = await createEvent(organizer, {
    orgId: org.id,
    slug: "my-event",
    title: "My Event",
    kind: "ysws",
    startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  if (!event.ok) throw new Error(`event setup failed: ${event.reason}`);
  return {
    eventId: event.id,
    publish: async () => {
      expect(await publishEvent(organizer, event.id)).toBe("ok");
    },
    // A draft sub-RSVP at /my-event/kickoff and a function that publishes it.
    addSub: async () => {
      const sub = await createEvent(organizer, {
        orgId: org.id,
        parentId: event.id,
        slug: "kickoff",
        title: "Kickoff call",
        kind: "ysws",
        startsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      });
      if (!sub.ok) throw new Error(`sub setup failed: ${sub.reason}`);
      return async () => {
        expect(await publishEvent(organizer, sub.id)).toBe("ok");
      };
    },
  };
}

describe("GET /api/v1/events/[slug]", () => {
  const call = () =>
    getEvent(new Request(`https://${ROOT}/api/v1/events/my-event`), EVENT);

  it("404s for a draft and serves the event once published", async () => {
    const { publish } = await setup();
    const draft = await call();
    expect(draft.status).toBe(404);
    expect((await draft.json()).error.code).toBe("not_found");

    await publish();
    const live = await call();
    expect(live.status).toBe(200);
    expect((await live.json()).event).toMatchObject({ slug: "my-event" });
  });
});

describe("Slack unfurls", () => {
  const url = `https://${ROOT}/my-event`;
  const shared: LinkSharedEvent = {
    type: "link_shared",
    channel: "C0CHAN",
    message_ts: "1700000000.000100",
    links: [{ domain: ROOT, url }],
  };

  it("ignores a draft link and unfurls it once published", async () => {
    const { eventId, publish } = await setup();
    const chatUnfurl = vi.fn<ChatUnfurl>(async () => ({}));
    expect(await unfurlLinks(shared, chatUnfurl, ROOT)).toBe(0);
    expect(chatUnfurl).not.toHaveBeenCalled();

    await publish();
    expect(await unfurlLinks(shared, chatUnfurl, ROOT)).toBe(1);
    const unfurls = chatUnfurl.mock.calls[0][0].unfurls as Record<
      string,
      unknown
    >;
    expect(Object.keys(unfurls)).toEqual([url]);
    expect(JSON.stringify(unfurls[url])).toContain(`"value":"${eventId}"`);
  });
});

describe("GET /e/[slug]/calendar.ics", () => {
  const call = () =>
    getIcs(new Request(`https://${ROOT}/e/my-event/calendar.ics`), EVENT);

  it("404s for a draft and serves the calendar once published", async () => {
    const { publish } = await setup();
    expect((await call()).status).toBe(404);

    await publish();
    const live = await call();
    expect(live.status).toBe(200);
    expect(live.headers.get("content-type")).toContain("text/calendar");
    expect(await live.text()).toContain("BEGIN:VCALENDAR");
  });
});

describe("GET /e/[slug]/[sub]/calendar.ics", () => {
  const call = (sub = "kickoff") =>
    getSubIcs(new Request(`https://${ROOT}/e/my-event/${sub}/calendar.ics`), {
      params: Promise.resolve({ slug: "my-event", sub }),
    });

  it("serves the sub-RSVP's calendar only once it and its program are published", async () => {
    const { publish, addSub } = await setup();
    const publishSub = await addSub();
    expect((await call()).status).toBe(404);
    await publishSub();
    expect((await call()).status).toBe(404);

    await publish();
    const live = await call();
    expect(live.status).toBe(200);
    const body = await live.text();
    expect(body).toContain("SUMMARY:Kickoff call");
    expect(body).toContain(`https://${ROOT}/my-event/kickoff`);
    expect(live.headers.get("content-disposition")).toContain("kickoff.ics");
  });

  it("404s for a sub-RSVP that doesn't exist or has a page's name", async () => {
    const { publish } = await setup();
    await publish();
    expect((await call("nope")).status).toBe(404);
    expect((await call("settings")).status).toBe(404);
  });
});

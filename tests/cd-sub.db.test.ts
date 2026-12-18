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
import { GET as cdSubIcs } from "@/app/cd/[host]/[sub]/calendar.ics/route";
import { closePool, getPool } from "@/lib/db";
import { getEventBySlug } from "@/lib/events";
import { eventUrl } from "@/lib/slug";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

// The real one uses Next's "use cache", which only exists inside the app.
vi.mock("@/lib/host-cache", async () => {
  const { lookupActiveHost } = await import("@/lib/domains");
  return { cachedActiveHost: lookupActiveHost };
});

const HOST = "rsvp.theirysws.org";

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

// A published program "my-ysws" on HOST with a published sub-RSVP "kickoff".
async function setup(domainStatus = "active") {
  const pool = getPool();
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const parent = await pool.query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind)
     VALUES (now(), $1, 'my-ysws', 'My YSWS', now() + interval '9 days', 'ysws')
     RETURNING id`,
    [org.rows[0].id],
  );
  await pool.query(
    `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
     VALUES (now(), $1, $2, 'kickoff', 'Kickoff call', now() + interval '3 days', 'ysws')`,
    [org.rows[0].id, parent.rows[0].id],
  );
  await pool.query(
    `INSERT INTO custom_domains (event_id, host, status, expires_at)
     VALUES ($1, $2, $3, now() + interval '30 days')`,
    [parent.rows[0].id, HOST, domainStatus],
  );
}

describe("a sub-RSVP on its program's custom domain", () => {
  const ics = (host: string, sub: string) =>
    cdSubIcs(new Request(`https://${host}/${sub}/calendar.ics`), {
      params: Promise.resolve({ host, sub }),
    });

  it("takes the program's domain as its own address", async () => {
    await setup();
    const sub = await getEventBySlug("my-ysws", "kickoff");
    expect(sub?.customHost).toBe(HOST);
    expect(eventUrl(sub!)).toBe(`https://${HOST}/kickoff`);
    expect(eventUrl((await getEventBySlug("my-ysws"))!)).toBe(
      `https://${HOST}`,
    );
  });

  it("stays on the root domain while the program's domain isn't active", async () => {
    await setup("pending");
    const sub = await getEventBySlug("my-ysws", "kickoff");
    expect(sub?.customHost).toBeNull();
    expect(eventUrl(sub!)).toBe("https://hackclub.rsvp/my-ysws/kickoff");
  });

  it("serves the sub-RSVP's calendar file there, linking back to the domain", async () => {
    await setup();
    const response = await ics(HOST, "kickoff");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("SUMMARY:Kickoff call");
    expect(body).toContain(`https://${HOST}/kickoff`);
  });

  it("404s for an unknown sub-RSVP or a host that isn't an active domain", async () => {
    await setup();
    expect((await ics(HOST, "nope")).status).toBe(404);
    expect((await ics("rsvp.unknown.org", "kickoff")).status).toBe(404);
  });
});

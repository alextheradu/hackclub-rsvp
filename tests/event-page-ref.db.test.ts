import { resolve } from "node:path";
import type { ReactElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import DomainSubPage from "@/app/cd/[host]/[sub]/page";
import DomainPage from "@/app/cd/[host]/page";
import SubPage from "@/app/e/[slug]/[sub]/page";
import EventPage from "@/app/e/[slug]/page";
import { closePool, getPool } from "@/lib/db";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const HOST = "rsvp.theirysws.org";
const PROGRAM = 1;
const SUB = 2;

let currentUser: { id: number } | null = null;
vi.mock("@/lib/auth", () => ({ getVisitor: async () => currentUser }));
// The real one uses Next's "use cache", which only exists inside the app.
vi.mock("@/lib/host-cache", async () => {
  const { lookupActiveHost } = await import("@/lib/domains");
  return { cachedActiveHost: lookupActiveHost };
});
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      "user-agent": "Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15",
      "cf-connecting-ip": "203.0.113.7",
    }),
}));
// next/font only works inside a Next build.
vi.mock("@/lib/theme-fonts", () => ({ fontFamily: () => "sans-serif" }));
// Server actions, which have their own tests.
vi.mock("@/app/e/[slug]/actions", () => ({
  cancelAction: async () => {},
  notificationsAction: async () => {},
  rsvpAction: async () => ({ message: null }),
  updateAnswersAction: async () => ({ message: null }),
}));

beforeAll(async () => {
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  vi.stubEnv("ROOT_DOMAIN", "hackclub.rsvp");
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  currentUser = null;
  await getPool().query(`
    INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@example.com');
    INSERT INTO orgs (name, slug) VALUES ('Club', 'club');
    INSERT INTO events (org_id, slug, title, kind, starts_at, published_at)
      VALUES (1, 'my-ysws', 'My YSWS', 'ysws', now() + interval '9 days', now());
    INSERT INTO events (org_id, parent_id, slug, title, kind, starts_at, published_at)
      VALUES (1, 1, 'kickoff', 'Kickoff', 'ysws', now() + interval '3 days', now());
    INSERT INTO custom_domains (event_id, host, status, expires_at)
      VALUES (1, '${HOST}', 'active', now() + interval '30 days');`);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await closePool();
});

type Query = Record<string, string | string[] | undefined>;

const props = <P>(params: P, query: Query) => ({
  params: Promise.resolve(params),
  searchParams: Promise.resolve(query),
});

async function render(page: Promise<ReactElement>): Promise<string> {
  const stream = await renderToReadableStream(await page);
  await stream.allReady;
  return new Response(stream).text();
}

async function viewsAfter(page: Promise<ReactElement>) {
  await render(page);
  const { rows } = await getPool().query(
    "SELECT event_id::int AS event, ref FROM event_views",
  );
  return rows;
}

describe("the ?ref on an event page's link", () => {
  const query = { ref: "Slack" };

  it("is saved with the view", async () => {
    const page = EventPage(props({ slug: "my-ysws" }, query));
    expect(await viewsAfter(page)).toEqual([{ event: PROGRAM, ref: "slack" }]);
  });

  it("is saved for a sub-RSVP", async () => {
    const page = SubPage(props({ slug: "my-ysws", sub: "kickoff" }, query));
    expect(await viewsAfter(page)).toEqual([{ event: SUB, ref: "slack" }]);
  });

  it("is saved on a custom domain", async () => {
    const page = DomainPage(props({ host: HOST }, query));
    expect(await viewsAfter(page)).toEqual([{ event: PROGRAM, ref: "slack" }]);
  });

  it("is saved for a sub-RSVP on a custom domain", async () => {
    const page = DomainSubPage(props({ host: HOST, sub: "kickoff" }, query));
    expect(await viewsAfter(page)).toEqual([{ event: SUB, ref: "slack" }]);
  });

  it("still counts the view when the tag is missing or odd", async () => {
    for (const odd of [{}, { ref: "<script>" }, { ref: ["a", "b"] }]) {
      await getPool().query("TRUNCATE event_views");
      const page = EventPage(props({ slug: "my-ysws" }, odd));
      expect(await viewsAfter(page)).toEqual([{ event: PROGRAM, ref: null }]);
    }
  });

  it("goes along with the RSVP form", async () => {
    const field = /<input type="hidden" name="ref" value="slack"/;
    expect(await render(EventPage(props({ slug: "my-ysws" }, query)))).toMatch(
      field,
    );
    expect(
      await render(DomainSubPage(props({ host: HOST, sub: "kickoff" }, query))),
    ).toMatch(field);
    expect(
      await render(EventPage(props({ slug: "my-ysws" }, {}))),
    ).not.toContain('name="ref"');
  });

  it("stays on links between a program and its events, and nowhere else", async () => {
    await getPool().query("UPDATE events SET subs_require_parent = true");
    currentUser = { id: 1 };
    const links = (html: string) =>
      [...html.matchAll(/href="(https:[^"]+)"/g)].map((match) => match[1]);
    const program = `https://${HOST}`;

    const at = async (query: Query) => ({
      program: links(
        await render(EventPage(props({ slug: "my-ysws" }, query))),
      ),
      sub: links(
        await render(
          SubPage(props({ slug: "my-ysws", sub: "kickoff" }, query)),
        ),
      ),
    });
    expect(await at(query)).toEqual({
      program: [`${program}/calendar.ics`, `${program}/kickoff?ref=slack`],
      // "Part of", then "Take me there" for someone not in the program yet.
      sub: [
        `${program}?ref=slack`,
        `${program}?ref=slack`,
        `${program}/kickoff/calendar.ics`,
      ],
    });
    expect((await at({})).program).toContain(`${program}/kickoff`);
    expect((await at({ ref: "<b>" })).sub[0]).toBe(program);
  });
});

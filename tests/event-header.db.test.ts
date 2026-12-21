import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { EventHeaderView } from "@/app/dashboard/events/[slug]/_components/EventHeaderView";
import { getProgramSubs } from "@/app/dashboard/events/[slug]/data";
import { closePool, getPool } from "@/lib/db";
import { getEventByKey } from "@/lib/events";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => "/dashboard/events/program.kickoff",
  useRouter: () => ({}),
}));

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  await getPool().query(`
    INSERT INTO users (hca_id, email, name) VALUES
      ('ident!pat', 'pat@example.com', 'Pat'), ('ident!cy', 'cy@example.com', 'Cy');
    INSERT INTO orgs (name, slug) VALUES ('Club', 'club');
    INSERT INTO events (org_id, slug, title, kind) VALUES (1, 'program', 'Program', 'ysws');
    INSERT INTO events (org_id, slug, title, kind, parent_id) VALUES
      (1, 'kickoff', 'Kickoff', 'ysws', 1), (1, 'secret', 'Secret Sibling', 'ysws', 1);
    INSERT INTO event_organizers (event_id, user_id) VALUES (1, 1), (2, 2);`);
});

afterAll(async () => {
  await closePool();
});

const PAT = 1;
const CY = 2;

async function header(userId: number) {
  const event = (await getEventByKey("program.kickoff"))!;
  return renderToStaticMarkup(
    createElement(EventHeaderView, {
      user: { id: userId, name: "x", email: "x@example.com" } as never,
      event,
      subs: await getProgramSubs(userId, event.parentId!),
      rsvpCount: 0,
      now: new Date(),
    }),
  );
}

it("hides the program's other events from someone added to just one", async () => {
  const html = await header(CY);
  expect(html).toContain("Kickoff");
  expect(html).toContain("Program");
  expect(html).not.toContain("Secret Sibling");
  // They can't open the program, so nothing links to it.
  expect(html).not.toContain('href="/dashboard/events/program"');
});

it("shows them all to someone who runs the program", async () => {
  const html = await header(PAT);
  expect(html).toContain("Secret Sibling (draft)");
  expect(html).toContain('href="/dashboard/events/program"');
});

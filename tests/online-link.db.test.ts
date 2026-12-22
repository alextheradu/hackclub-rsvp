import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { OnlineFact } from "@/app/e/[slug]/OnlineFact";
import { closePool, getPool } from "@/lib/db";
import { getEventBySlug } from "@/lib/events";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

let currentUser: { id: number } | null = null;
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => currentUser }));

const ORGANIZER = 1;
const GOING = 2;
const WAITLISTED = 3;
const LEFT = 4;

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  await getPool().query(`
    INSERT INTO users (hca_id, email) VALUES
      ('ident!o', 'o@example.com'), ('ident!g', 'g@example.com'),
      ('ident!w', 'w@example.com'), ('ident!l', 'l@example.com');
    INSERT INTO orgs (name, slug) VALUES ('Club', 'club');
    INSERT INTO org_members (org_id, user_id, role) VALUES (1, 1, 'owner');
    INSERT INTO events (org_id, slug, title, kind, starts_at, online_url, published_at)
      VALUES (1, 'call', 'Call', 'irl', now() + interval '1 day', 'https://meet.example.com/secret', now());
    INSERT INTO rsvps (event_id, user_id, status) VALUES
      (1, 2, 'confirmed'), (1, 3, 'waitlisted'), (1, 4, 'cancelled');`);
});

afterAll(async () => {
  await closePool();
});

async function render(userId: number | null): Promise<string> {
  currentUser = userId === null ? null : { id: userId };
  const event = (await getEventBySlug("call"))!;
  return renderToStaticMarkup(await OnlineFact({ event }));
}

it("gives the link to people who are going and to organizers", async () => {
  for (const id of [GOING, ORGANIZER]) {
    expect(await render(id)).toContain(
      'href="https://meet.example.com/secret"',
    );
  }
});

it("never sends the link to anyone else", async () => {
  for (const id of [null, WAITLISTED, LEFT]) {
    const html = await render(id);
    expect(html).not.toContain("meet.example.com");
    expect(html).toContain("Online");
    expect(html).toContain("Link shows once you&#x27;re going");
  }
});

it("puts it under the address when there is one", async () => {
  await getPool().query(
    "UPDATE events SET location_display = 'Burlington, VT'",
  );
  expect(await render(null)).toContain(
    "Online link shows once you&#x27;re going",
  );
});

it("doesn't promise the link once nobody can RSVP", async () => {
  await getPool().query(
    "UPDATE events SET starts_at = now() - interval '1 day'",
  );
  expect(await render(null)).not.toContain("once you");
  await getPool().query(
    "UPDATE events SET starts_at = now() + interval '1 day', cancelled_at = now()",
  );
  expect(await render(null)).not.toContain("once you");
});

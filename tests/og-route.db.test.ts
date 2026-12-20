import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/og/[...path]/route";
import { closePool, getPool } from "@/lib/db";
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

async function event(
  slug: string,
  opts: { published?: boolean; parentId?: number; title?: string } = {},
) {
  const pool = getPool();
  const org = await pool.query(
    `INSERT INTO orgs (name, slug) VALUES ('Club', 'club')
     ON CONFLICT (slug) DO UPDATE SET name = orgs.name RETURNING id`,
  );
  const { rows } = await pool.query(
    `INSERT INTO events (org_id, slug, title, kind, parent_id, starts_at, published_at)
     VALUES ($1, $2, $3, 'ysws', $4, '2027-01-10T23:00:00Z', $5) RETURNING id`,
    [
      org.rows[0].id,
      slug,
      opts.title ?? "Hack Night",
      opts.parentId ?? null,
      opts.published === false ? null : new Date(),
    ],
  );
  return Number(rows[0].id);
}

function get(...path: string[]) {
  return GET(new Request(`https://hackclub.rsvp/api/og/${path.join("/")}`), {
    params: Promise.resolve({ path }),
  });
}

async function expectPng(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
}

describe("GET /api/og", () => {
  it("draws the landing card", async () => {
    await expectPng(await get("home"));
  });

  it("draws a published event's card, cached for good", async () => {
    await event("hack-night");
    const res = await get("event", "hack-night");
    await expectPng(res);
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  it("draws a published sub-RSVP of a published program", async () => {
    const program = await event("program");
    await event("kickoff", { parentId: program });
    await expectPng(await get("event", "program.kickoff"));
  });

  it("still draws a card for a very long title", async () => {
    await event("long-one", { title: "A".repeat(120) });
    await expectPng(await get("event", "long-one"));
  });

  it("has nothing for a draft", async () => {
    await event("secret", { published: false });
    expect((await get("event", "secret")).status).toBe(404);
  });

  it("has nothing for a sub-RSVP whose program is a draft", async () => {
    const program = await event("program", { published: false });
    await event("kickoff", { parentId: program });
    expect((await get("event", "program.kickoff")).status).toBe(404);
  });

  it("has nothing for unknown or malformed paths", async () => {
    for (const path of [
      ["event", "nope-nope"],
      ["event", "a.b.c"],
      ["event", "UPPER"],
      ["event", "../x"],
      ["event"],
      ["something"],
      [],
    ]) {
      expect((await get(...path)).status).toBe(404);
    }
  });
});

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
import { eventMetadata } from "@/app/e/[slug]/EventView";
import { metadata as landingMetadata } from "@/app/page";
import { closePool, getPool } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

let currentUser: { id: number } | null = null;
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => currentUser }));
// Every next/font/google loader, as the page imports them for its fonts.
vi.mock(
  "next/font/google",
  () =>
    new Proxy(
      {},
      {
        // Not "then", or the mock would look like a promise.
        has: (_, key) => key !== "then",
        get: (_, key) =>
          key === "then"
            ? undefined
            : () => ({
                className: "",
                variable: "",
                style: { fontFamily: "x" },
              }),
      },
    ),
);

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  currentUser = null;
});

afterAll(async () => {
  await closePool();
});

async function seed(published: boolean) {
  const pool = getPool();
  const user = await pool.query(
    "INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@example.com') RETURNING id",
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  await pool.query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [org.rows[0].id, user.rows[0].id],
  );
  await pool.query(
    `INSERT INTO events (org_id, slug, title, kind, published_at)
     VALUES ($1, 'hack-night', 'Hack Night', 'ysws', $2)`,
    [org.rows[0].id, published ? new Date() : null],
  );
  return Number(user.rows[0].id);
}

describe("link preview metadata", () => {
  it("gives a published event its generated image", async () => {
    await seed(true);
    const meta = await eventMetadata("hack-night");
    const image = new RegExp(
      `^https://${rootDomain().replace(/\./g, "\\.")}/api/og/event/hack-night\\?v=[0-9a-f]{10}$`,
    );
    expect(meta.openGraph?.images).toEqual([
      expect.objectContaining({ url: expect.stringMatching(image) }),
    ]);
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("gives a draft no image, even for its organizer", async () => {
    currentUser = { id: await seed(false) };
    const meta = await eventMetadata("hack-night");
    expect(meta.openGraph?.images).toBeUndefined();
    expect(meta.twitter).toBeUndefined();
  });

  it("gives the landing page the hackclub.rsvp image", () => {
    expect(landingMetadata.openGraph?.images).toEqual([
      `https://${rootDomain()}/api/og/home`,
    ]);
    expect(landingMetadata.twitter).toMatchObject({
      card: "summary_large_image",
    });
  });
});

describe("a sub-RSVP's preview", () => {
  it("changes with its program's design, which the sub-RSVP wears", async () => {
    await seed(true);
    const pool = getPool();
    await pool.query(
      `INSERT INTO events (org_id, parent_id, slug, title, kind, published_at)
       SELECT org_id, id, 'kickoff', 'Kickoff', 'ysws', now()
       FROM events WHERE slug = 'hack-night'`,
    );
    const imageOf = async () => {
      const meta = await eventMetadata("hack-night", "kickoff");
      return (meta.openGraph?.images as { url: string }[])[0].url;
    };
    const before = await imageOf();
    await pool.query(
      `UPDATE events SET theme = '{"accent": "#00aa55"}'::jsonb WHERE slug = 'hack-night'`,
    );
    expect(await imageOf()).not.toBe(before);
  });
});

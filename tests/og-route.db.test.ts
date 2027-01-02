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
import { GET } from "@/app/api/og/[...path]/route";
import { closePool, getPool } from "@/lib/db";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

// Lets a test hand the card a logo that passed the checks but can't be drawn.
const logo = vi.hoisted(() => ({ broken: false }));
vi.mock("@/lib/link-preview", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/link-preview")>();
  return {
    ...real,
    logoDataUrl: (...args: Parameters<typeof real.logoDataUrl>) =>
      logo.broken
        ? Promise.resolve("data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==")
        : real.logoDataUrl(...args),
  };
});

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

  it("draws a card once, whatever the version in the URL says", async () => {
    const id = await event("kept", { title: "Drawn once" });
    const fetchCard = (v: string) =>
      GET(new Request(`https://hackclub.rsvp/api/og/event/kept?v=${v}`), {
        params: Promise.resolve({ path: ["event", "kept"] }),
      });
    for (const v of ["a", "b", "c"]) await expectPng(await fetchCard(v));
    const { rows } = await getPool().query(
      "SELECT sum(count)::int AS drawn FROM rate_limits WHERE key = $1",
      [`og:event:${id}`],
    );
    expect(rows[0].drawn).toBe(1);
  });

  it("doesn't keep a card whose logo couldn't be read", async () => {
    const id = await event("logo", { title: "Logo is away" });
    await getPool().query("UPDATE events SET logo_key = 'logos/1/x.png'");
    for (const [name, value] of Object.entries({
      // Nothing listens there, so every read fails.
      R2_ENDPOINT: "https://127.0.0.1:9",
      R2_ACCESS_KEY_ID: "a",
      R2_SECRET_ACCESS_KEY: "b",
      R2_BUCKET: "c",
    }))
      vi.stubEnv(name, value);
    for (let i = 0; i < 2; i++) {
      const res = await get("event", "logo");
      expect(res.headers.get("cache-control")).toBe("no-store");
      await expectPng(res);
    }
    vi.unstubAllEnvs();
    const { rows } = await getPool().query(
      "SELECT sum(count)::int AS drawn FROM rate_limits WHERE key = $1",
      [`og:event:${id}`],
    );
    expect(rows[0].drawn).toBe(2);
  });

  it("draws the card without a logo that can't be drawn, and doesn't keep it", async () => {
    await event("bad-logo", { title: "Truncated logo" });
    logo.broken = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await get("event", "bad-logo");
      await expectPng(res);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining("logo can't be drawn"),
      );
    } finally {
      logo.broken = false;
      error.mockRestore();
    }
  });

  it("falls back to the plain card once an event has had too many", async () => {
    const id = await event("busy", { title: "Too many" });
    const day = Math.floor(Date.now() / 86400000) * 86400000;
    for (const start of [day, day + 86400000])
      await getPool().query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 100)",
        [`og:event:${id}`, new Date(start)],
      );
    const res = await get("event", "busy");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/\/api\/og\/home$/);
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

import { resolve } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { GET as cdLogo } from "@/app/cd/[host]/logo/[file]/route";
import { GET as eventLogo } from "@/app/e/[slug]/logo/[file]/route";
import { closePool, getPool } from "@/lib/db";
import {
  removeEventFont,
  removeEventLogo,
  setEventFont,
  setEventLogo,
} from "@/lib/logo";
import type { ObjectStorage } from "@/lib/r2";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

// The real one uses Next's "use cache", which only exists inside the app.
vi.mock("@/lib/host-cache", async () => {
  const { lookupActiveHost } = await import("@/lib/domains");
  return { cachedActiveHost: lookupActiveHost };
});

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closePool();
});

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1,
]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 2]);

// Stands in for R2. `broken` makes the named calls throw.
function memoryStorage(broken: ("put" | "delete")[] = []) {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const storage: ObjectStorage = {
    async put(key, bytes, contentType) {
      if (broken.includes("put")) throw new Error("r2: put failed with 500");
      objects.set(key, { bytes, contentType });
    },
    async get(key) {
      return objects.get(key) ?? null;
    },
    async delete(key) {
      if (broken.includes("delete"))
        throw new Error("r2: delete failed with 500");
      objects.delete(key);
    },
  };
  return { storage, objects };
}

async function setup() {
  const pool = getPool();
  const users = await pool.query(
    `INSERT INTO users (hca_id, email) VALUES ('ident!o', 'o@example.com'), ('ident!x', 'x@example.com')
     RETURNING id`,
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const organizer = Number(users.rows[0].id);
  await pool.query(
    "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
    [org.rows[0].id, organizer],
  );
  const event = await pool.query(
    `INSERT INTO events (org_id, slug, title, starts_at, kind)
     VALUES ($1, 'my-event', 'My Event', now() + interval '7 days', 'ysws') RETURNING id`,
    [org.rows[0].id],
  );
  return {
    organizer,
    outsider: Number(users.rows[1].id),
    eventId: Number(event.rows[0].id),
  };
}

async function logoKey() {
  const { rows } = await getPool().query("SELECT logo_key FROM events");
  return rows[0].logo_key as string | null;
}

describe("setEventLogo", () => {
  it("stores the file and points the event at it", async () => {
    const { organizer, eventId } = await setup();
    const { storage, objects } = memoryStorage();
    const result = await setEventLogo(organizer, eventId, PNG, storage);
    if (!result.ok) throw new Error(result.reason);

    expect(result.key).toMatch(
      new RegExp(`^logos/${eventId}/[0-9a-f]{16}\\.png$`),
    );
    expect(await logoKey()).toBe(result.key);
    expect(objects.get(result.key)).toEqual({
      bytes: PNG,
      contentType: "image/png",
    });
  });

  it("replaces a logo under a new key and deletes the old file", async () => {
    const { organizer, eventId } = await setup();
    const { storage, objects } = memoryStorage();
    const first = await setEventLogo(organizer, eventId, PNG, storage);
    const second = await setEventLogo(organizer, eventId, JPEG, storage);
    if (!first.ok || !second.ok) throw new Error("upload failed");

    expect(second.key).not.toBe(first.key);
    expect(second.key.endsWith(".jpg")).toBe(true);
    expect([...objects.keys()]).toEqual([second.key]);
    expect(await logoKey()).toBe(second.key);
  });

  it("refuses bad files and outsiders without storing anything", async () => {
    const { organizer, outsider, eventId } = await setup();
    const { storage, objects } = memoryStorage();
    const svg = new TextEncoder().encode("<svg></svg>");
    expect(await setEventLogo(organizer, eventId, svg, storage)).toEqual({
      ok: false,
      reason: "type",
    });
    expect(await setEventLogo(outsider, eventId, PNG, storage)).toEqual({
      ok: false,
      reason: "not_member",
    });
    expect(objects.size).toBe(0);
    expect(await logoKey()).toBeNull();
  });

  it("leaves the event untouched when the upload fails", async () => {
    const { organizer, eventId } = await setup();
    const good = memoryStorage();
    const first = await setEventLogo(organizer, eventId, PNG, good.storage);
    if (!first.ok) throw new Error(first.reason);

    const { storage } = memoryStorage(["put"]);
    expect(await setEventLogo(organizer, eventId, JPEG, storage)).toEqual({
      ok: false,
      reason: "storage",
    });
    expect(await logoKey()).toBe(first.key);
  });

  it("still succeeds when the old file can't be deleted", async () => {
    const { organizer, eventId } = await setup();
    const { storage } = memoryStorage(["delete"]);
    await setEventLogo(organizer, eventId, PNG, storage);
    const second = await setEventLogo(organizer, eventId, JPEG, storage);
    if (!second.ok) throw new Error(second.reason);
    expect(await logoKey()).toBe(second.key);
  });
});

describe("removeEventLogo", () => {
  it("clears the logo and deletes the file, for org members only", async () => {
    const { organizer, outsider, eventId } = await setup();
    const { storage, objects } = memoryStorage();
    await setEventLogo(organizer, eventId, PNG, storage);

    expect(await removeEventLogo(outsider, eventId, storage)).toBe(false);
    expect(objects.size).toBe(1);

    expect(await removeEventLogo(organizer, eventId, storage)).toBe(true);
    expect(objects.size).toBe(0);
    expect(await logoKey()).toBeNull();
    // Nothing left to remove is fine.
    expect(await removeEventLogo(organizer, eventId, storage)).toBe(true);
  });
});

describe("event font", () => {
  const WOFF2 = new TextEncoder().encode("wOF2 pretend font");

  async function keys() {
    const { rows } = await getPool().query(
      "SELECT logo_key, font_key FROM events",
    );
    return rows[0] as { logo_key: string | null; font_key: string | null };
  }

  it("is stored beside the logo without disturbing it", async () => {
    const { organizer, outsider, eventId } = await setup();
    const { storage, objects } = memoryStorage();
    const logo = await setEventLogo(organizer, eventId, PNG, storage);
    const font = await setEventFont(organizer, eventId, WOFF2, storage);
    if (!logo.ok || !font.ok) throw new Error("upload failed");

    expect(font.key).toMatch(
      new RegExp(`^fonts/${eventId}/[0-9a-f]{16}\\.woff2$`),
    );
    expect(await keys()).toEqual({ logo_key: logo.key, font_key: font.key });
    expect(objects.get(font.key)?.contentType).toBe("font/woff2");

    // An image is not a font, and outsiders can't touch it.
    expect(await setEventFont(organizer, eventId, PNG, storage)).toEqual({
      ok: false,
      reason: "type",
    });
    expect(await removeEventFont(outsider, eventId, storage)).toBe(false);

    expect(await removeEventFont(organizer, eventId, storage)).toBe(true);
    expect(await keys()).toEqual({ logo_key: logo.key, font_key: null });
    expect([...objects.keys()]).toEqual([logo.key]);
  });
});

describe("GET /logo/[file]", () => {
  const req = () => new Request("https://my-event.hackclub.rsvp/logo/x.png");
  const params = <T>(value: T) => ({ params: Promise.resolve(value) });

  // R2 configured, answering every read with a PNG.
  function stubR2() {
    vi.stubEnv("R2_ENDPOINT", "https://acct.r2.cloudflarestorage.com");
    vi.stubEnv("R2_ACCESS_KEY_ID", "id");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
    vi.stubEnv("R2_BUCKET", "bucket");
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: Request) => {
      urls.push(input.url);
      return new Response(PNG);
    });
    return urls;
  }

  it("serves the event's logo from the bucket", async () => {
    const { organizer, eventId } = await setup();
    const { storage } = memoryStorage();
    const made = await setEventLogo(organizer, eventId, PNG, storage);
    if (!made.ok) throw new Error(made.reason);
    const file = made.key.split("/").pop()!;
    const urls = stubR2();

    const res = await eventLogo(req(), params({ slug: "my-event", file }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(urls).toEqual([
      `https://acct.r2.cloudflarestorage.com/bucket/${made.key}`,
    ]);

    const wrong = await eventLogo(
      req(),
      params({ slug: "my-event", file: "0000000000000000.png" }),
    );
    expect(wrong.status).toBe(404);
    const noEvent = await eventLogo(req(), params({ slug: "nope-nope", file }));
    expect(noEvent.status).toBe(404);
    expect(urls).toHaveLength(1);
  });

  it("serves it on the event's active custom domain, and 404s on other hosts", async () => {
    const { organizer, eventId } = await setup();
    const made = await setEventLogo(
      organizer,
      eventId,
      PNG,
      memoryStorage().storage,
    );
    if (!made.ok) throw new Error(made.reason);
    const file = made.key.split("/").pop()!;
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.example.org', 'active', now() + interval '90 days')`,
      [eventId],
    );
    stubR2();

    const res = await cdLogo(req(), params({ host: "rsvp.example.org", file }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");

    const other = await cdLogo(
      req(),
      params({ host: "nope.example.org", file }),
    );
    expect(other.status).toBe(404);
  });
});

import { resolve } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import {
  cancelAction,
  rsvpAction,
  updateAnswersAction,
  type RsvpFormState,
} from "@/app/e/[slug]/actions";
import { closePool, getPool } from "@/lib/db";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

let currentUser: { id: number } | null = null;
const revalidatePath = vi.hoisted(() => vi.fn());
let host = "hackclub.rsvp";
const jar = new Map<string, string>();
vi.mock("@/lib/auth", () => ({ getVisitor: async () => currentUser }));
vi.mock("next/cache", () => ({ revalidatePath, cacheLife: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host }),
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => void jar.set(name, value),
  }),
}));

const GOING = 1;
const NOT_GOING = 2;

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  revalidatePath.mockClear();
  currentUser = { id: GOING };
  host = "hackclub.rsvp";
  jar.clear();
  await getPool().query(`
    INSERT INTO users (hca_id, email) VALUES
      ('ident!g', 'g@example.com'), ('ident!n', 'n@example.com');
    INSERT INTO orgs (name, slug) VALUES ('Club', 'club');
    INSERT INTO events (org_id, slug, title, kind, starts_at, published_at, questions)
      VALUES (1, 'party', 'Party', 'irl', now() + interval '1 day', now(),
              '[{"id":"diet","label":"Diet","type":"text","required":true}]');
    INSERT INTO rsvps (event_id, user_id, status, answers) VALUES
      (1, 1, 'confirmed', '{"diet":"none"}');`);
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await closePool();
});

function submit(diet: string, prev: RsvpFormState = { message: null }) {
  const form = new FormData();
  form.set("q_diet", diet);
  return updateAnswersAction("party", null, prev, form);
}

async function savedDiet(): Promise<string> {
  const { rows } = await getPool().query(
    "SELECT answers FROM rsvps WHERE event_id = 1 AND user_id = 1",
  );
  return rows[0].answers.diet;
}

it("saves the new answers and refreshes the event page", async () => {
  expect(await submit("vegan")).toEqual({
    message: null,
    savedAt: expect.any(Number),
  });
  expect(await savedDiet()).toBe("vegan");
  expect(revalidatePath).toHaveBeenCalledWith("/e/party");
});

it("points at the bad answer and keeps what was typed", async () => {
  expect(await submit(" ")).toEqual({
    message: "Check your answers and try again.",
    fieldErrors: { diet: "This question is required." },
    values: { diet: " " },
  });
  expect(await savedDiet()).toBe("none");
});

it("remembers the last save when the next one is rejected", async () => {
  const prev = { message: null, savedAt: 123 };
  expect(await submit(" ", prev)).toMatchObject({ savedAt: 123 });
});

it("refuses someone who isn't going", async () => {
  currentUser = { id: NOT_GOING };
  expect((await submit("vegan")).message).toBe(
    "You don't have an RSVP to this event.",
  );
});

it("sends signed-out people to sign in", async () => {
  currentUser = null;
  await expect(submit("vegan")).rejects.toThrow("NEXT_REDIRECT");
  expect(await savedDiet()).toBe("none");
});

it("counts toward the same limit as RSVPing", async () => {
  // A frozen clock, so the ten hits can't straddle two one-minute windows.
  vi.useFakeTimers({ toFake: ["Date"] });
  for (let i = 0; i < 10; i++) await hit(`rsvp:user:${GOING}`, 10, 60);
  expect(await submit("vegan")).toEqual({
    message: RATE_LIMIT_MESSAGE,
    values: { diet: "vegan" },
  });
  expect(await savedDiet()).toBe("none");
});

it("on a custom domain, only acts on that domain's event", async () => {
  await getPool().query(`
    INSERT INTO events (org_id, slug, title, kind, starts_at, published_at)
      VALUES (1, 'other', 'Other', 'irl', now() + interval '1 day', now());
    INSERT INTO custom_domains (event_id, host, status, expires_at) VALUES
      (1, 'rsvp.party.org', 'active', now() + interval '9 days'),
      (2, 'rsvp.other.org', 'active', now() + interval '9 days');`);
  host = "rsvp.other.org";
  expect((await submit("vegan")).message).toBe("Event not found.");
  host = "rsvp.gone.org";
  expect((await submit("vegan")).message).toBe("Event not found.");
  expect(await savedDiet()).toBe("none");
  host = "rsvp.party.org";
  expect((await submit("vegan")).message).toBeNull();
  expect(await savedDiet()).toBe("vegan");
});

it("starts a custom domain's sign-in in that browser", async () => {
  await getPool().query(`
    INSERT INTO custom_domains (event_id, host, status, expires_at) VALUES
      (1, 'rsvp.party.org', 'active', now() + interval '9 days');`);
  host = "rsvp.party.org";
  currentUser = null;
  const error = await submit("vegan").catch((thrown) => thrown);
  expect(jar.get("__Host-rsvp_handoff")).toMatch(/^[\w-]{22}$/);
  expect(error.digest).toContain(
    encodeURIComponent(`nonce=${jar.get("__Host-rsvp_handoff")}`),
  );
});

function rsvp(ref?: string) {
  const form = new FormData();
  form.set("q_diet", "vegan");
  if (ref !== undefined) form.set("ref", ref);
  return rsvpAction("party", null, { message: null }, form);
}

it("saves the link's ?ref with the RSVP, and drops an odd one", async () => {
  for (const [ref, saved] of [
    ["Slack", "slack"],
    ["<script>", null],
    [undefined, null],
  ] as const) {
    await getPool().query("DELETE FROM rsvps");
    expect(await rsvp(ref)).toMatchObject({ message: null });
    const { rows } = await getPool().query("SELECT ref FROM rsvps");
    expect(rows).toEqual([{ ref: saved }]);
  }
});

it("brings the ?ref back after signing in", async () => {
  currentUser = null;
  const digest = async (ref?: string) =>
    (await rsvp(ref).catch((thrown) => thrown)).digest;
  expect(await digest("slack")).toContain("returnTo=/e/party?ref=slack;");
  expect(await digest("a&b=c")).toContain("returnTo=/e/party;");
  expect(await digest()).toContain("returnTo=/e/party;");
});

it("says whether they got in, and nothing when the RSVP is refused", async () => {
  await getPool().query("DELETE FROM rsvps");
  expect(await rsvp()).toEqual({ message: null, joined: "confirmed" });

  await getPool().query("UPDATE events SET capacity = 1");
  currentUser = { id: NOT_GOING };
  expect(await rsvp()).toEqual({ message: null, joined: "waitlisted" });

  await getPool().query("DELETE FROM rsvps");
  const blank = new FormData();
  const refused = await rsvpAction("party", null, { message: null }, blank);
  expect(refused.message).not.toBeNull();
  expect(refused).not.toHaveProperty("joined");
});

it("says whether it cancelled", async () => {
  const status = async () =>
    (await getPool().query("SELECT status FROM rsvps")).rows[0].status;
  expect(await cancelAction("nope", null)).toBe(false);

  vi.useFakeTimers({ toFake: ["Date"] });
  for (let i = 0; i < 10; i++) await hit(`rsvp:user:${GOING}`, 10, 60);
  expect(await cancelAction("party", null)).toBe(false);
  expect(await status()).toBe("confirmed");

  vi.advanceTimersByTime(60_000);
  expect(await cancelAction("party", null)).toBe(true);
  expect(await status()).toBe("cancelled");
});

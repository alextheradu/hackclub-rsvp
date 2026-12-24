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
  updateAnswersAction,
  type RsvpFormState,
} from "@/app/e/[slug]/actions";
import { closePool, getPool } from "@/lib/db";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

let currentUser: { id: number } | null = null;
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => currentUser }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "hackclub.rsvp" }),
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

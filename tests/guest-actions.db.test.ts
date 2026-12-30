import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  broadcastAction,
  letInAction,
  removeGuestAction,
} from "@/app/dashboard/events/[slug]/actions";
import { closePool, getPool } from "@/lib/db";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

let currentUser: { id: number } | null = null;
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => currentUser }));
vi.mock("next/cache", () => ({ revalidatePath }));

const ORGANIZER = 1;
const GOING = 2;

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  revalidatePath.mockClear();
  currentUser = { id: ORGANIZER };
  await getPool().query(`
    INSERT INTO users (hca_id, email) VALUES
      ('ident!o', 'o@example.com'), ('ident!g', 'g@example.com'), ('ident!w', 'w@example.com');
    INSERT INTO orgs (name, slug) VALUES ('Club', 'club');
    INSERT INTO org_members (org_id, user_id, role) VALUES (1, 1, 'owner');
    INSERT INTO events (org_id, slug, title, kind, starts_at, published_at, capacity)
      VALUES (1, 'party', 'Party', 'irl', now() + interval '1 day', now(), 1);
    INSERT INTO rsvps (event_id, user_id, status) VALUES
      (1, 2, 'confirmed'), (1, 3, 'waitlisted');`);
});

afterAll(async () => {
  await closePool();
});

const form = (rsvpId: string) => {
  const data = new FormData();
  data.set("rsvpId", rsvpId);
  return data;
};

async function statuses(): Promise<string[]> {
  const { rows } = await getPool().query(
    "SELECT status FROM rsvps ORDER BY id",
  );
  return rows.map((row) => row.status);
}

it("lets someone in and refreshes the dashboard and the event page", async () => {
  await letInAction("party", form("2"));
  expect(await statuses()).toEqual(["confirmed", "confirmed"]);
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/events/party",
    "layout",
  );
  expect(revalidatePath).toHaveBeenCalledWith("/e/party");
});

it("removes someone, and the next in line gets the seat", async () => {
  await removeGuestAction("party", form("1"));
  expect(await statuses()).toEqual(["cancelled", "confirmed"]);
});

it("does nothing for non-organizers, bad ids or an unknown event", async () => {
  for (const id of ["", "0", "-1", "1.5", "x", "99"]) {
    await letInAction("party", form(id));
    await removeGuestAction("party", form(id));
  }
  await removeGuestAction("nope", form("1"));
  currentUser = { id: GOING };
  await letInAction("party", form("2"));
  await removeGuestAction("party", form("2"));
  expect(await statuses()).toEqual(["confirmed", "waitlisted"]);
});

it("sends signed-out people to sign in", async () => {
  currentUser = null;
  await expect(letInAction("party", form("2"))).rejects.toThrow(
    "NEXT_REDIRECT",
  );
  expect(await statuses()).toEqual(["confirmed", "waitlisted"]);
});

async function messaged(to?: string, answer?: string) {
  const data = new FormData();
  data.set("message", "Hi");
  if (to !== undefined) data.set("to", to);
  if (answer !== undefined) data.set("answer", answer);
  const state = await broadcastAction(
    "party",
    { error: null, done: null },
    data,
  );
  const { rows } = await getPool().query(
    `SELECT (payload->>'rsvpId')::int AS id FROM outbox
     WHERE channel = 'slack' ORDER BY id`,
  );
  return { state, ids: rows.map((row) => row.id) };
}

it("messages the group that was picked, or everyone", async () => {
  expect((await messaged("waitlisted")).ids).toEqual([2]);
  await getPool().query("DELETE FROM outbox");
  expect((await messaged("confirmed")).ids).toEqual([1]);
  await getPool().query("DELETE FROM outbox");
  expect((await messaged("")).ids).toEqual([1, 2]);
});

it("messages nobody when the group makes no sense", async () => {
  expect(await messaged("cancelled")).toEqual({
    state: { error: "Pick who gets the message.", done: null },
    ids: [],
  });
});

it("messages only the people who picked an answer", async () => {
  await getPool().query(`
    UPDATE events SET questions =
      '[{"id":"slot","label":"Slot","type":"select","options":["Day 1: AM","Day 1: PM"]}]';
    UPDATE rsvps SET answers = '{"slot":"Day 1: AM"}' WHERE id = 1;
    UPDATE rsvps SET answers = '{"slot":"Day 1: PM"}' WHERE id = 2;`);
  expect((await messaged("", "slot:Day 1: PM")).ids).toEqual([2]);
  await getPool().query("DELETE FROM outbox");
  expect((await messaged("", "")).ids).toEqual([1, 2]);
});

it("messages nobody when the answer isn't on the event", async () => {
  for (const answer of ["slot:Day 1: PM", "nonsense"]) {
    expect(await messaged("", answer)).toEqual({
      state: {
        error:
          "That question or answer isn't on this event any more. Reload and pick again.",
        done: null,
      },
      ids: [],
    });
  }
});

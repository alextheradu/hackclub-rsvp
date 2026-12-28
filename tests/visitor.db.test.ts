import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getCurrentUser, getVisitor } from "@/lib/auth";
import { closePool, getPool } from "@/lib/db";
import { signSession } from "@/lib/session";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const SECRET = "test-session-secret";
const HOST = "rsvp.theirysws.org";
let host = "hackclub.rsvp";
let cookie = "";

// Without a request around, React's cache() would remember between tests.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host }),
  cookies: async () => ({
    get: (name: string) =>
      name === "rsvp_session" ? { name, value: cookie } : undefined,
  }),
}));

beforeAll(async () => {
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("ROOT_DOMAIN", "hackclub.rsvp");
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
  await getPool().query(
    "INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@example.com')",
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await closePool();
});

const seen = async () => [
  (await getVisitor())?.id ?? null,
  (await getCurrentUser())?.id ?? null,
];

it("takes a custom domain's session there, but never as a dashboard login", async () => {
  cookie = signSession({ uid: 1, v: 0, host: HOST }, SECRET);
  for (const at of [HOST, `${HOST.toUpperCase()}:443`]) {
    host = at;
    expect(await seen()).toEqual([1, null]);
  }
  for (const at of [
    "hackclub.rsvp",
    "my-ysws.hackclub.rsvp",
    "rsvp.other.org",
  ]) {
    host = at;
    expect(await seen()).toEqual([null, null]);
  }
});

it("takes an ordinary session on every host of ours", async () => {
  cookie = signSession({ uid: 1, v: 0 }, SECRET);
  for (const at of ["hackclub.rsvp", "my-ysws.hackclub.rsvp"]) {
    host = at;
    expect(await seen()).toEqual([1, 1]);
  }
});

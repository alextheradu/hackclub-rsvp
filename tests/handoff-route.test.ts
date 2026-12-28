import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/cd/[host]/auth/handoff/route";
import { HANDOFF_COOKIE, signHandoff } from "@/lib/handoff";
import { verifySession } from "@/lib/session";

vi.mock("@/lib/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/ratelimit")>()),
  hit: async () => ({ allowed: true }),
}));

const SECRET = "test-session-secret";
const HOST = "rsvp.theirysws.org";
const NONCE = "AAAAAAAAAAAAAAAAAAAAAA";
const TO = { host: HOST, nonce: NONCE };
const WHO = { uid: 42, v: 3 };

let held: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === HANDOFF_COOKIE && held ? { name, value: held } : undefined,
  }),
}));

vi.mock("@/lib/host-cache", () => ({
  cachedActiveHost: async (host: string) =>
    host === "rsvp.theirysws.org" ? { slug: "my-ysws" } : null,
}));
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = SECRET;
  held = NONCE;
});

afterEach(() => {
  if (saved === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = saved;
});

function call(query: string, host = HOST) {
  return GET(new Request(`http://app:3000/cd/${host}/auth/handoff?${query}`), {
    params: Promise.resolve({ host }),
  });
}

function sessionUid(response: Response): number | null {
  const cookie = response.headers.get("set-cookie") ?? "";
  const token = /(?:^|;\s*|,\s*)rsvp_session=([^;]+)/.exec(cookie)?.[1];
  return token ? (verifySession(token, SECRET, Date.now(), HOST)?.uid ?? null) : null;
}

describe("GET /auth/handoff on a custom domain", () => {
  it("sets a session cookie for the user and redirects to next", async () => {
    const token = signHandoff(WHO, TO, SECRET);
    const response = await call(
      `token=${encodeURIComponent(token)}&next=${encodeURIComponent("/?a=b")}`,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`https://${HOST}/?a=b`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(sessionUid(response)).toBe(42);
    // Stays on the custom domain alone.
    expect(response.headers.get("set-cookie")).not.toMatch(/domain=/i);
  });

  it("gives a session that is worth nothing on the main site", async () => {
    const response = await call(`token=${signHandoff(WHO, TO, SECRET)}&next=/`);
    const token = /rsvp_session=([^;]+)/.exec(
      response.headers.get("set-cookie") ?? "",
    )?.[1];
    expect(token).toBeDefined();
    expect(verifySession(token!, SECRET)).toBeNull();
  });

  it("does not sign in a browser that didn't start here", async () => {
    const token = signHandoff(WHO, TO, SECRET);
    for (const other of [undefined, "BBBBBBBBBBBBBBBBBBBBBB"]) {
      held = other;
      expect(sessionUid(await call(`token=${token}&next=/`))).toBeNull();
    }
  });

  it("does not sign in with a token made for another host", async () => {
    const token = signHandoff(
      WHO,
      { ...TO, host: "rsvp.otherysws.org" },
      SECRET,
    );
    const response = await call(`token=${encodeURIComponent(token)}&next=/`);
    expect(response.headers.get("location")).toBe(`https://${HOST}/`);
    expect(sessionUid(response)).toBeNull();
  });

  it("does not sign in without a token", async () => {
    const response = await call("next=/");
    expect(sessionUid(response)).toBeNull();
  });

  it("404s on a host that is not an active custom domain", async () => {
    const response = await call("next=/", "rsvp.unknown-ysws.org");
    expect(response.status).toBe(404);
  });

  it("never redirects off the custom domain", async () => {
    const response = await call(`next=${encodeURIComponent("//evil.com/x")}`);
    expect(response.headers.get("location")).toBe(`https://${HOST}/`);
  });
});

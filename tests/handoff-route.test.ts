import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/cd/[host]/auth/handoff/route";
import { signHandoff } from "@/lib/handoff";
import { verifySession } from "@/lib/session";

vi.mock("@/lib/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/ratelimit")>()),
  hit: async () => ({ allowed: true }),
}));

const SECRET = "test-session-secret";
const HOST = "rsvp.theirysws.org";

vi.mock("@/lib/host-cache", () => ({
  cachedActiveHost: async (host: string) =>
    host === "rsvp.theirysws.org" ? { slug: "my-ysws" } : null,
}));
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = SECRET;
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
  return token ? (verifySession(token, SECRET)?.uid ?? null) : null;
}

describe("GET /auth/handoff on a custom domain", () => {
  it("sets a session cookie for the user and redirects to next", async () => {
    const token = signHandoff(42, HOST, SECRET);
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

  it("does not sign in with a token made for another host", async () => {
    const token = signHandoff(42, "rsvp.otherysws.org", SECRET);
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

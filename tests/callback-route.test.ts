import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/oauth/callback/route";
import { verifySession } from "@/lib/session";

const jar = new Map<string, string>();
let hcaDown = false;
const options = new Map<string, { domain?: string } | undefined>();
let signedIn = false;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string, opts?: { domain?: string }) => {
      jar.set(name, value);
      options.set(name, opts);
    },
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/ratelimit")>()),
  hit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => (signedIn ? { id: 1 } : null),
}));
vi.mock("@/lib/hca", async (original) => ({
  ...(await original<typeof import("@/lib/hca")>()),
  exchangeCode: async () => {
    if (hcaDown) throw new Error("hca down");
    return { accessToken: "token" };
  },
  fetchUserinfo: async () => ({ slack_id: null }),
}));
vi.mock("@/lib/slack", () => ({
  fetchSlackProfile: async () => ({ avatarUrl: null, slackName: null }),
}));
const markSignedUp = vi.fn(async (_userId: number) => {});
vi.mock("@/lib/users", () => ({
  upsertUser: async () => ({ id: 7, banned: false, sessionVersion: 0 }),
  markSignedUp: (userId: number) => markSignedUp(userId),
}));
vi.mock("@/lib/organizer-invite", () => ({ inviteOrganizers: async () => {} }));
const acceptInvites = vi.fn(async (_userId: number): Promise<number[]> => []);
vi.mock("@/lib/event-organizers", () => ({
  acceptInvites: (userId: number) => acceptInvites(userId),
}));
vi.mock("@/lib/host-cache", () => ({ activeCustomReturnTo: async () => null }));

const callback = (query: string, host = "hackclub.rsvp") =>
  GET(
    new Request(`https://${host}/oauth/callback?${query}`, {
      headers: { host },
    }),
  );

beforeEach(() => {
  jar.clear();
  options.clear();
  signedIn = false;
  hcaDown = false;
  markSignedUp.mockClear();
  acceptInvites.mockReset().mockResolvedValue([]);
  vi.stubEnv("SESSION_SECRET", "test-secret");
});

describe("GET /oauth/callback with a state that doesn't match", () => {
  it("offers a way back in instead of a dead end", async () => {
    jar.set("hca_state", "expected");
    const res = await callback("state=other&code=abc");
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain('href="/login"');
    expect(html).not.toContain("Invalid state");
    // The pending login is left alone, and nobody is signed in.
    expect(jar.get("hca_state")).toBe("expected");
    expect(jar.has("session")).toBe(false);
  });

  it("does the same with no state cookie at all", async () => {
    expect((await callback("state=other&code=abc")).status).toBe(400);
  });

  it("sends someone who is already signed in to the dashboard", async () => {
    signedIn = true;
    // next/navigation's redirect() throws; the digest carries the target.
    await expect(callback("state=other&code=abc")).rejects.toMatchObject({
      digest: expect.stringContaining(";/dashboard;"),
    });
    expect(jar.has("session")).toBe(false);
  });
});

describe("GET /oauth/callback that signs someone in", () => {
  const signIn = async (host?: string) => {
    jar.set("hca_state", "expected");
    await expect(callback("state=expected&code=abc", host)).rejects.toThrow();
  };

  it("shares the session with every event subdomain", async () => {
    vi.stubEnv("ROOT_DOMAIN", "hackclub.rsvp");
    await signIn();
    expect(verifySession(jar.get("rsvp_session") ?? "", "test-secret")).toEqual(
      { uid: 7, v: 0 },
    );
    expect(options.get("rsvp_session")?.domain).toBe("hackclub.rsvp");
  });

  it("replaces a sign-in from before the cookie was shared", async () => {
    jar.set("session", "someone-else");
    await signIn();
    expect(jar.has("session")).toBe(false);
  });

  it("turns the person's co-organizer invites into access", async () => {
    await signIn();
    expect(acceptInvites).toHaveBeenCalledWith(7);
  });

  it("counts the sign-up button as signing up, but not an RSVP", async () => {
    jar.set("hca_return_to", "/e/party");
    await signIn();
    expect(markSignedUp).not.toHaveBeenCalled();
    jar.set("hca_return_to", "/dashboard");
    await signIn();
    expect(markSignedUp).toHaveBeenCalledWith(7);
  });

  it("still signs in when accepting invites fails", async () => {
    acceptInvites.mockRejectedValue(new Error("db hiccup"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await signIn();
    expect(verifySession(jar.get("rsvp_session") ?? "", "test-secret")).toEqual(
      { uid: 7, v: 0 },
    );
  });

  it("keeps the cookie on the host in local development", async () => {
    vi.stubEnv("ROOT_DOMAIN", "localhost");
    await signIn("localhost:3000");
    expect(jar.has("rsvp_session")).toBe(true);
    expect(options.get("rsvp_session")?.domain).toBeUndefined();
  });
});

describe("GET /oauth/callback when Hack Club Auth fails", () => {
  it("shows a page with the way back in, on a status Cloudflare passes through", async () => {
    hcaDown = true;
    jar.set("hca_state", "expected");
    const res = await callback("state=expected&code=abc");
    // An origin 502 or 504 is replaced by Cloudflare's own bare error page.
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain('href="/login"');
    expect(jar.has("rsvp_session")).toBe(false);
  });
});

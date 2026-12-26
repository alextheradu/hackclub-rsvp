import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { signSession } from "@/lib/session";

const SECRET = "test-secret";

function visit(url: string, cookie?: string) {
  const { host } = new URL(url);
  return proxy(
    new NextRequest(url, { headers: { host, ...(cookie ? { cookie } : {}) } }),
  );
}

const session = (name = "rsvp_session", secret = SECRET) =>
  `${name}=${signSession({ uid: 7 }, secret)}`;

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("ROOT_DOMAIN", "hackclub.rsvp");
});

describe("proxy: the landing page for someone already signed in", () => {
  it("sends them to the dashboard, on the host they used", () => {
    for (const url of [
      "https://hackclub.rsvp/",
      "https://www.hackclub.rsvp/",
    ]) {
      const res = visit(url, session());
      expect(res.status).toBe(307);
      // Same host; Next sends it to the browser as a relative "/dashboard".
      expect(res.headers.get("location")).toBe(new URL("/dashboard", url).href);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("also accepts the cookie from before it was shared across subdomains", () => {
    expect(visit("https://hackclub.rsvp/", session("session")).status).toBe(
      307,
    );
  });

  it("shows the landing page to everyone else", () => {
    const cases = [
      undefined,
      "rsvp_session=not-a-token",
      // Signed with another secret, or already expired.
      session("rsvp_session", "other-secret"),
      `rsvp_session=${signSession({ uid: 7 }, SECRET, 0)}`,
    ];
    for (const cookie of cases) {
      const res = visit("https://hackclub.rsvp/", cookie);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("leaves every other page alone, signed in or not", () => {
    for (const path of [
      "/docs",
      "/dashboard",
      "/login",
      "/feedback",
      "/lander",
    ]) {
      const res = visit(`https://hackclub.rsvp${path}`, session());
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("never redirects an event's own front page", () => {
    // On an event subdomain or a custom domain "/" is the event, not the
    // landing page.
    for (const url of [
      "https://my-ysws.hackclub.rsvp/",
      "https://rsvp.theirysws.org/",
      "https://hackclub.rsvp/my-ysws",
    ]) {
      const res = visit(url, session());
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-rewrite")).toContain("/");
    }
  });

  it("does nothing when the secret isn't configured", () => {
    vi.stubEnv("SESSION_SECRET", "");
    const res = visit("https://hackclub.rsvp/", session());
    expect(res.headers.get("location")).toBeNull();
  });
});

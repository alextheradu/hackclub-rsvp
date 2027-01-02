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

const session = (name = "rsvp_session") =>
  `${name}=${signSession({ uid: 7, v: 0 }, SECRET)}`;

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("ROOT_DOMAIN", "hackclub.rsvp");
});

describe("proxy", () => {
  it("shows the landing page to everyone, signed in or not", () => {
    for (const cookie of [undefined, session(), session("session")]) {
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
});

import { describe, expect, it } from "vitest";
import {
  handoffUrl,
  parseCustomReturnTo,
  signInUrl,
  signHandoff,
  verifyHandoff,
} from "@/lib/handoff";
import { signSession } from "@/lib/session";

const SECRET = "test-secret";
const HOST = "rsvp.theirysws.org";
const NOW = 1_800_000_000_000;

describe("signHandoff / verifyHandoff", () => {
  it("round-trips the user id for the same host", () => {
    const token = signHandoff(42, HOST, SECRET, NOW);
    expect(verifyHandoff(token, HOST, SECRET, NOW + 1_000)).toBe(42);
  });

  it("only works on the host it was made for", () => {
    const token = signHandoff(42, HOST, SECRET, NOW);
    expect(verifyHandoff(token, "rsvp.otherysws.org", SECRET, NOW)).toBeNull();
  });

  it("expires after 60 seconds", () => {
    const token = signHandoff(42, HOST, SECRET, NOW);
    expect(verifyHandoff(token, HOST, SECRET, NOW + 59_999)).toBe(42);
    expect(verifyHandoff(token, HOST, SECRET, NOW + 60_000)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const token = signHandoff(42, HOST, "other-secret", NOW);
    expect(verifyHandoff(token, HOST, SECRET, NOW)).toBeNull();
  });

  it("rejects a token whose user id or expiry was changed", () => {
    const [, expiry, signature] = signHandoff(42, HOST, SECRET, NOW).split(".");
    expect(
      verifyHandoff(`1.${expiry}.${signature}`, HOST, SECRET, NOW),
    ).toBeNull();
    expect(
      verifyHandoff(`42.${NOW + 999_999}.${signature}`, HOST, SECRET, NOW),
    ).toBeNull();
  });

  it("does not accept a session token as a handoff", () => {
    const session = signSession({ uid: 42 }, SECRET, NOW);
    expect(verifyHandoff(session, HOST, SECRET, NOW)).toBeNull();
  });

  it("rejects malformed tokens", () => {
    for (const bad of [
      "",
      "a.b",
      "a.b.c.d",
      "0.9999999999999.x",
      "-1.9999999999999.x",
    ]) {
      expect(verifyHandoff(bad, HOST, SECRET, NOW)).toBeNull();
    }
  });
});

describe("parseCustomReturnTo", () => {
  it("splits an https custom-domain URL into host and path", () => {
    expect(parseCustomReturnTo("https://RSVP.Theirysws.org/?x=1")).toEqual({
      host: "rsvp.theirysws.org",
      path: "/?x=1",
    });
  });

  it("rejects relative, non-https, app-host and odd URLs", () => {
    for (const bad of [
      null,
      "/dashboard",
      "http://rsvp.theirysws.org/",
      "javascript:alert(1)",
      "https://hackclub.rsvp/dashboard",
      "https://my-ysws.hackclub.rsvp/",
      "https://localhost/",
      "https://user:pw@rsvp.theirysws.org/",
      "https://rsvp.theirysws.org:8443/",
      "https://",
    ]) {
      expect(parseCustomReturnTo(bad)).toBeNull();
    }
  });

  it("falls back to / for a path that would leave the host", () => {
    expect(parseCustomReturnTo("https://rsvp.theirysws.org//evil.com")).toEqual(
      { host: "rsvp.theirysws.org", path: "/" },
    );
  });
});

describe("handoffUrl", () => {
  it("points at the custom domain with a token for that host", () => {
    const url = new URL(
      handoffUrl({ host: HOST, path: "/?a=b" }, 42, SECRET, NOW),
    );
    expect(url.origin).toBe(`https://${HOST}`);
    expect(url.pathname).toBe("/auth/handoff");
    expect(url.searchParams.get("next")).toBe("/?a=b");
    expect(
      verifyHandoff(url.searchParams.get("token")!, HOST, SECRET, NOW),
    ).toBe(42);
  });
});

describe("signInUrl", () => {
  it("uses the local login page on the app's own hosts", () => {
    expect(signInUrl("hackclub.rsvp", "my-ysws", "hackclub.rsvp")).toBe(
      "/login?returnTo=/e/my-ysws",
    );
    expect(signInUrl("localhost:3000", "my-ysws", "hackclub.rsvp")).toBe(
      "/login?returnTo=/e/my-ysws",
    );
  });

  it("returns to a sub-RSVP's page after signing in", () => {
    expect(signInUrl("hackclub.rsvp", "my-ysws/kickoff", "hackclub.rsvp")).toBe(
      "/login?returnTo=/e/my-ysws/kickoff",
    );
    expect(
      signInUrl("my-ysws.hackclub.rsvp", "my-ysws/kickoff", "hackclub.rsvp"),
    ).toBe("https://hackclub.rsvp/login?returnTo=/e/my-ysws/kickoff");
  });

  it("sends visitors on an event's own subdomain to the root domain's login", () => {
    // /login on my-ysws.hackclub.rsvp would be the event's path: a 404.
    expect(signInUrl("my-ysws.hackclub.rsvp", "my-ysws", "hackclub.rsvp")).toBe(
      "https://hackclub.rsvp/login?returnTo=/e/my-ysws",
    );
  });

  it("brings a custom-domain visitor back to the sub-RSVP they were on", () => {
    const url = new URL(
      signInUrl("rsvp.theirysws.org", "my-ysws/kickoff", "hackclub.rsvp"),
    );
    expect(parseCustomReturnTo(url.searchParams.get("returnTo"))).toEqual({
      host: "rsvp.theirysws.org",
      path: "/kickoff",
    });
  });

  it("sends custom-domain visitors to hackclub.rsvp and back", () => {
    const url = new URL(
      signInUrl("RSVP.Theirysws.org", "my-ysws", "hackclub.rsvp"),
    );
    expect(url.origin).toBe("https://hackclub.rsvp");
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("returnTo")).toBe(
      "https://rsvp.theirysws.org/",
    );
    expect(parseCustomReturnTo(url.searchParams.get("returnTo"))).toEqual({
      host: "rsvp.theirysws.org",
      path: "/",
    });
  });
});

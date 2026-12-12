import { describe, expect, it } from "vitest";
import { validateCustomHost } from "@/lib/domains";

const ROOT = "hackclub.rsvp";

function check(raw: string) {
  return validateCustomHost(raw, ROOT);
}

describe("validateCustomHost", () => {
  it.each([
    ["rsvp.theirysws.org", "rsvp.theirysws.org"],
    ["rsvp.theirysws.co.uk", "rsvp.theirysws.co.uk"],
    ["events.rsvp.theirysws.org", "events.rsvp.theirysws.org"],
    ["www.theirysws.org", "www.theirysws.org"],
    ["RSVP.Theirysws.ORG", "rsvp.theirysws.org"],
    ["  rsvp.theirysws.org  ", "rsvp.theirysws.org"],
    ["rsvp.theirysws.org.", "rsvp.theirysws.org"],
    ["rsvp.bücher.de", "rsvp.xn--bcher-kva.de"],
    ["my-club.theirysws.org", "my-club.theirysws.org"],
  ])("accepts %j as %j", (raw, host) => {
    expect(check(raw)).toEqual({ ok: true, host });
  });

  it.each(["theirysws.org", "theirysws.co.uk", "THEIRYSWS.ORG."])(
    "rejects the apex domain %j",
    (raw) => {
      expect(check(raw)).toEqual({ ok: false, reason: "apex" });
    },
  );

  it.each(["1.2.3.4", "[::1]", "::1", "2001:db8::1", "192.168.0.1"])(
    "rejects the IP address %j",
    (raw) => {
      expect(check(raw)).toEqual({ ok: false, reason: "ip" });
    },
  );

  it.each([
    "hackclub.rsvp",
    "foo.hackclub.rsvp",
    "events.hackclub.rsvp",
    "domains.hackclub.rsvp",
    "a.b.hackclub.rsvp",
    "FOO.HACKCLUB.RSVP.",
  ])("rejects our own domain %j", (raw) => {
    expect(check(raw)).toEqual({ ok: false, reason: "reserved" });
  });

  it.each([
    "",
    "   ",
    "https://rsvp.theirysws.org",
    "rsvp.theirysws.org/path",
    "rsvp.theirysws.org:8443",
    "user@rsvp.theirysws.org",
    "rsvp theirysws.org",
    "rsvp..theirysws.org",
    "-rsvp.theirysws.org",
    "rsvp-.theirysws.org",
    "rsvp_x.theirysws.org",
    "*.theirysws.org",
    "localhost",
    "rsvp.localhost",
    "rsvp.theirysws.local",
    "rsvp.theirysws.example",
    "rsvp.theirysws.notarealtld",
    `${"a".repeat(64)}.theirysws.org`,
    `${"a.".repeat(130)}theirysws.org`,
  ])("rejects the malformed host %j", (raw) => {
    expect(check(raw)).toEqual({ ok: false, reason: "format" });
  });

  it("is not fooled by a lookalike of our domain", () => {
    expect(check("rsvp.hackclub.rsvp.evil.com")).toEqual({
      ok: true,
      host: "rsvp.hackclub.rsvp.evil.com",
    });
    expect(check("nothackclub.rsvp")).toEqual({ ok: false, reason: "apex" });
  });
});

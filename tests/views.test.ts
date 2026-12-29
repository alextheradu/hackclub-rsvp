import { describe, expect, it } from "vitest";
import { isBot, parseRef, rsvpRate, viewDay, visitorKey } from "@/lib/views";

const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

describe("isBot", () => {
  it("lets real browsers through", () => {
    expect(isBot(SAFARI)).toBe(false);
    expect(
      isBot(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(false);
  });

  it("drops crawlers, link previews, scripts and a missing user agent", () => {
    for (const ua of [
      null,
      "",
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
      "facebookexternalhit/1.1",
      "curl/8.7.1",
      "python-requests/2.32.0",
      "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/130.0.0.0 Safari/537.36",
    ]) {
      expect(isBot(ua)).toBe(true);
    }
  });
});

describe("visitorKey", () => {
  const key = (ip: string, ua: string, day: string, secret = "s3cret") =>
    visitorKey(ip, ua, day, secret);

  it("is the same for one visitor on one day", () => {
    expect(key("1.2.3.4", SAFARI, "2026-12-18")).toBe(
      key("1.2.3.4", SAFARI, "2026-12-18"),
    );
  });

  it("changes with the visitor, the day and the secret", () => {
    const base = key("1.2.3.4", SAFARI, "2026-12-18");
    expect(key("1.2.3.5", SAFARI, "2026-12-18")).not.toBe(base);
    expect(key("1.2.3.4", "Other", "2026-12-18")).not.toBe(base);
    expect(key("1.2.3.4", SAFARI, "2026-12-19")).not.toBe(base);
    expect(key("1.2.3.4", SAFARI, "2026-12-18", "other")).not.toBe(base);
  });

  it("doesn't contain the IP address", () => {
    expect(key("1.2.3.4", SAFARI, "2026-12-18")).not.toContain("1.2.3.4");
  });
});

describe("viewDay", () => {
  it("is the UTC date", () => {
    expect(viewDay(new Date("2026-12-18T03:59:00-05:00"))).toBe("2026-12-18");
    expect(viewDay(new Date("2026-12-17T23:59:00Z"))).toBe("2026-12-17");
  });
});

describe("rsvpRate", () => {
  it("is the percent of visitors who RSVPed", () => {
    expect(rsvpRate(1, 4)).toBe(25);
    expect(rsvpRate(0, 4)).toBe(0);
    expect(rsvpRate(4, 4)).toBe(100);
  });

  it("is null with no visitors, or more RSVPs than visitors", () => {
    expect(rsvpRate(0, 0)).toBeNull();
    expect(rsvpRate(5, 4)).toBeNull();
  });
});

describe("parseRef", () => {
  it("keeps a plain tag, in lower case", () => {
    expect(parseRef("slack")).toBe("slack");
    expect(parseRef("Hack-Club_2026")).toBe("hack-club_2026");
    expect(parseRef("a".repeat(32))).toBe("a".repeat(32));
  });

  it("drops anything odd", () => {
    for (const odd of [
      "",
      "a".repeat(33),
      "two words",
      "slack\n",
      "ada@example.com",
      "https://example.com",
      "<b>slack</b>",
      "café",
    ]) {
      expect(parseRef(odd), odd).toBeNull();
    }
  });

  it("drops a missing or repeated ?ref", () => {
    expect(parseRef(undefined)).toBeNull();
    expect(parseRef(["slack", "email"])).toBeNull();
    expect(parseRef(["slack"])).toBeNull();
  });
});

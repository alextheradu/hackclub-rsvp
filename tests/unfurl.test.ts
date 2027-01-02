import { describe, expect, it } from "vitest";
import { DEFAULT_THEME } from "@/lib/theme";
import { buildUnfurl, parseEventLink, type UnfurlEvent } from "@/lib/unfurl";

const ROOT = "hackclub.rsvp";

describe("parseEventLink", () => {
  it.each([
    ["https://my-ysws.hackclub.rsvp", "my-ysws"],
    ["https://my-ysws.hackclub.rsvp/", "my-ysws"],
    ["https://events.hackclub.rsvp/my-event", "my-event"],
    ["https://hackclub.rsvp/my-event", "my-event"],
    ["https://hackclub.rsvp/my-event/", "my-event"],
    ["http://hackclub.rsvp/my-event", "my-event"],
    ["https://HACKCLUB.RSVP/my-event", "my-event"],
    ["https://hackclub.rsvp/my-event?utm=slack#top", "my-event"],
    // A sub-RSVP, named by its key.
    ["https://hackclub.rsvp/my-ysws/kickoff", "my-ysws.kickoff"],
    ["https://hackclub.rsvp/my-ysws/kickoff/", "my-ysws.kickoff"],
    ["https://events.hackclub.rsvp/my-ysws/kickoff", "my-ysws.kickoff"],
    ["https://my-ysws.hackclub.rsvp/kickoff", "my-ysws.kickoff"],
    ["https://my-ysws.hackclub.rsvp/kickoff?x=1", "my-ysws.kickoff"],
  ])("accepts %s", (link, slug) => {
    expect(parseEventLink(link, ROOT)).toBe(slug);
  });

  it.each([
    "https://evil.com/my-event",
    "https://hackclub.rsvp.evil.com/my-event",
    "https://www.hackclub.rsvp",
    "https://rsvp.theirysws.org",
    "https://rsvp.theirysws.org/my-event",
    "https://hackclub.rsvp",
    "https://hackclub.rsvp/dashboard",
    "https://hackclub.rsvp/my-event/roster",
    "https://hackclub.rsvp/my-ysws/kickoff/calendar.ics",
    "https://hackclub.rsvp/my-ysws/kickoff/more",
    "https://hackclub.rsvp/dashboard/kickoff",
    "https://hackclub.rsvp/my-ysws/Kick.off",
    "https://my-ysws.hackclub.rsvp/settings",
    "https://my-ysws.hackclub.rsvp/kickoff/more",
    "https://www.hackclub.rsvp/kickoff",
    "https://a.b.hackclub.rsvp",
    "https://hackclub.rsvp:8443/my-event",
    "https://user:pass@hackclub.rsvp/my-event",
    "ftp://hackclub.rsvp/my-event",
    "javascript:alert(1)",
    "not a url",
  ])("rejects %s", (link) => {
    expect(parseEventLink(link, ROOT)).toBeNull();
  });
});

function event(overrides: Partial<UnfurlEvent> = {}): UnfurlEvent {
  return {
    id: 42,
    title: "Hack Night",
    orgName: "Hack Club",
    startsAt: new Date("2026-12-05T23:00:00Z"),
    endsAt: null,
    timezone: "UTC",
    locationDisplay: "HQ, Shelburne VT",
    capacity: null,
    confirmed: 0,
    cancelled: false,
    ended: false,
    opensAt: null,
    description: null,
    theme: DEFAULT_THEME,
    logoUrl: null,
    imageUrl: "https://hackclub.rsvp/api/og/event/hack-night?v=0123456789",
    ...overrides,
  };
}

const URL_ = "https://hackclub.rsvp/hack-night";

function texts(payload: ReturnType<typeof buildUnfurl>): string {
  return JSON.stringify(payload);
}

function actions(payload: ReturnType<typeof buildUnfurl>) {
  const block = payload.blocks.find((b) => b.type === "actions") as
    | { elements: { action_id?: string; value?: string; url?: string }[] }
    | undefined;
  return block?.elements ?? [];
}

describe("buildUnfurl", () => {
  it("bolds the title and shows when, where and who", () => {
    const out = texts(buildUnfurl(event(), URL_));
    expect(out).toContain("*Hack Night*");
    expect(out).not.toContain(`<${URL_}|`);
    expect(out).toContain("Hack Club");
    expect(out).toContain("HQ, Shelburne VT");
    expect(out).toContain("Dec");
  });

  it("shows spots left when the event has a capacity", () => {
    expect(
      texts(buildUnfurl(event({ capacity: 30, confirmed: 18 }), URL_)),
    ).toContain("12 spots left");
  });

  it("says 1 spot, not 1 spots", () => {
    expect(
      texts(buildUnfurl(event({ capacity: 30, confirmed: 29 }), URL_)),
    ).toContain("1 spot left");
  });

  it("shows no spot count for an unlimited event", () => {
    expect(texts(buildUnfurl(event(), URL_))).not.toMatch(/spots? left/);
  });

  it("offers the waitlist once the event is full", () => {
    const payload = buildUnfurl(event({ capacity: 10, confirmed: 10 }), URL_);
    expect(texts(payload)).toContain("waitlist");
    expect(texts(payload)).not.toMatch(/spots? left/);
    expect(actions(payload)[0]).toMatchObject({ action_id: "rsvp" });
  });

  it("has an RSVP button carrying the event id and a link button", () => {
    const [rsvp, view] = actions(buildUnfurl(event(), URL_));
    expect(rsvp).toMatchObject({ action_id: "rsvp", value: "42" });
    expect(view).toMatchObject({ url: URL_ });
  });

  it("drops the RSVP button for a cancelled event", () => {
    const payload = buildUnfurl(event({ cancelled: true }), URL_);
    expect(texts(payload)).toContain("cancelled");
    expect(actions(payload).some((a) => a.action_id === "rsvp")).toBe(false);
  });

  it("drops the RSVP button once the event has ended", () => {
    const payload = buildUnfurl(event({ ended: true }), URL_);
    expect(actions(payload).some((a) => a.action_id === "rsvp")).toBe(false);
  });

  it("says when RSVPs open instead of offering the button early", () => {
    const opensAt = new Date("2026-12-01T18:00:00Z");
    const payload = buildUnfurl(event({ opensAt, capacity: 10 }), URL_);
    expect(texts(payload)).toContain(
      "RSVPs open Tue, Dec 1, 2026 · 6:00 PM UTC",
    );
    expect(texts(payload)).not.toContain("spots left");
    expect(actions(payload).some((a) => a.action_id === "rsvp")).toBe(false);
  });

  it("escapes &, < and > so a title can't ping or inject links", () => {
    const out = texts(
      buildUnfurl(event({ title: "<!channel> & <https://x.y|z>" }), URL_),
    );
    expect(out).toContain("&lt;!channel&gt; &amp; &lt;https://x.y|z&gt;");
    expect(out).not.toContain("<!channel>");
  });
});

function section(payload: ReturnType<typeof buildUnfurl>) {
  return payload.blocks[0] as {
    text: { text: string };
    accessory?: { type: string; image_url: string; alt_text: string };
  };
}

describe("buildUnfurl, what the event is", () => {
  it("shows the first two lines of the description under the title", () => {
    const description =
      "Ship a bot.\n\nGet stickers and a hoodie.\nThird line.";
    expect(section(buildUnfurl(event({ description }), URL_)).text.text).toBe(
      "*Hack Night*\nShip a bot.\nGet stickers and a hoodie.",
    );
  });

  it("drops the stars around bold text, which Slack writes differently", () => {
    const description = "Win **a hoodie**.";
    expect(section(buildUnfurl(event({ description }), URL_)).text.text).toBe(
      "*Hack Night*\nWin a hoodie.",
    );
  });

  it("cuts a long description at 200 characters", () => {
    const text = section(
      buildUnfurl(event({ description: "a".repeat(500) }), URL_),
    ).text.text;
    expect(text).toBe(`*Hack Night*\n${"a".repeat(199)}…`);
  });

  it("never cuts an emoji in half", () => {
    const description = `${"a".repeat(198)}🎉🎉🎉`;
    const text = section(buildUnfurl(event({ description }), URL_)).text.text;
    expect(text).toBe(`*Hack Night*\n${"a".repeat(198)}🎉…`);
  });

  it("escapes the description so it can't ping", () => {
    const out = texts(
      buildUnfurl(event({ description: "<!channel> come" }), URL_),
    );
    expect(out).toContain("&lt;!channel&gt; come");
  });

  it("shows the organizer's Slack blurb instead of the description", () => {
    const theme = { ...DEFAULT_THEME, slackBlurb: "Build a bot, get a hoodie" };
    const text = section(
      buildUnfurl(event({ theme, description: "Long text" }), URL_),
    ).text.text;
    expect(text).toBe("*Hack Night*\nBuild a bot, get a hoodie");
  });

  it("shows a PNG or JPEG logo beside the text, never WebP", () => {
    const logo = "https://hack-night.hackclub.rsvp/logo/ab12.png";
    expect(
      section(buildUnfurl(event({ logoUrl: logo }), URL_)).accessory,
    ).toEqual({ type: "image", image_url: logo, alt_text: "Hack Night logo" });
    expect(
      section(
        buildUnfurl(
          event({ logoUrl: "https://hack-night.hackclub.rsvp/logo/ab12.webp" }),
          URL_,
        ),
      ).accessory,
    ).toBeUndefined();
  });

  it("adds the big preview image only when the organizer turns it on", () => {
    const off = buildUnfurl(event(), URL_);
    expect(off.blocks.some((b) => b.type === "image")).toBe(false);
    const on = buildUnfurl(
      event({ theme: { ...DEFAULT_THEME, slackImage: true } }),
      URL_,
    );
    expect(on.blocks.find((b) => b.type === "image")).toEqual({
      type: "image",
      image_url: "https://hackclub.rsvp/api/og/event/hack-night?v=0123456789",
      alt_text: "Hack Night",
    });
  });
});

describe("buildUnfurl, the RSVP button", () => {
  it("uses the event's button label", () => {
    const theme = { ...DEFAULT_THEME, buttonLabel: "Count me in" };
    expect(actions(buildUnfurl(event({ theme }), URL_))[0]).toMatchObject({
      text: { text: "Count me in" },
    });
  });

  it("says Join waitlist when full, whatever the label", () => {
    const theme = { ...DEFAULT_THEME, buttonLabel: "Count me in" };
    expect(
      actions(
        buildUnfurl(event({ theme, capacity: 5, confirmed: 5 }), URL_),
      )[0],
    ).toMatchObject({ text: { text: "Join waitlist" } });
  });

  it.each([
    ["green", "primary"],
    ["red", "danger"],
    ["gray", undefined],
  ] as const)("is %s when chosen", (slackButton, style) => {
    const theme = { ...DEFAULT_THEME, slackButton };
    const [rsvp] = actions(buildUnfurl(event({ theme }), URL_)) as {
      style?: string;
    }[];
    expect(rsvp.style).toBe(style);
  });
});

describe("buildUnfurl, the org name", () => {
  it("leaves the org out when the organizer hides the host", () => {
    const theme = { ...DEFAULT_THEME, showHost: false };
    expect(texts(buildUnfurl(event({ theme }), URL_))).not.toContain(
      "Hack Club",
    );
  });
});

describe("buildUnfurl, mentions", () => {
  it("never turns a bare @here or @channel into a mention", () => {
    const text = (
      buildUnfurl(event({ description: "@here come, @channel too" }), URL_)
        .blocks[0] as { text: { verbatim?: boolean } }
    ).text;
    expect(text.verbatim).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  eventKey,
  eventUrl,
  fontUrl,
  logoUrl,
  parseEventKey,
  slugify,
  subRsvpUrl,
  unfurlUrl,
  validateSlug,
} from "@/lib/slug";

const RESERVED = [
  "www",
  "origin",
  "domains",
  "events",
  "dev",
  "app",
  "api",
  "admin",
  "mail",
  "static",
  "assets",
  "login",
  "logout",
  "dashboard",
  "oauth",
  "docs",
  "feedback",
  "lander",
];

describe("validateSlug", () => {
  it("accepts a normal slug", () => {
    expect(validateSlug("my-event-2026")).toEqual({ ok: true });
  });

  it("accepts the shortest and longest allowed slugs", () => {
    expect(validateSlug("abc")).toEqual({ ok: true });
    expect(validateSlug("a".repeat(40))).toEqual({ ok: true });
  });

  it.each([
    ["too short", "ab"],
    ["empty", ""],
    ["capitals", "Has Caps"],
    ["underscore", "has_underscore"],
    ["41 characters", "a".repeat(41)],
    ["a dot", "my.event"],
    ["a slash", "my/event"],
  ])("rejects %s as a format error", (_label, slug) => {
    expect(validateSlug(slug)).toEqual({ ok: false, reason: "format" });
  });

  it.each(RESERVED)("rejects the reserved name %s", (slug) => {
    expect(validateSlug(slug)).toEqual({ ok: false, reason: "reserved" });
  });

  it.each(["logo", "font", "auth", "roster", "settings", "design", "new"])(
    "rejects %s for a sub-RSVP, where it would shadow a page",
    (slug) => {
      expect(validateSlug(slug, true)).toEqual({
        ok: false,
        reason: "reserved",
      });
      expect(validateSlug(slug)).toEqual({ ok: true });
    },
  );

  it("lets a sub-RSVP use a name only the site itself reserves", () => {
    expect(validateSlug("docs", true)).toEqual({ ok: true });
    expect(validateSlug("ab", true)).toEqual({ ok: false, reason: "format" });
  });

  it("rejects the unicode lookalike for www", () => {
    expect(validateSlug("ｗｗｗ")).toEqual({ ok: false, reason: "format" });
  });
});

describe("eventUrl", () => {
  it("lives on the apex domain for every kind", () => {
    expect(eventUrl({ kind: "ysws", slug: "my-ysws" })).toBe(
      "https://hackclub.rsvp/my-ysws",
    );
    expect(eventUrl({ kind: "irl", slug: "my-meetup" })).toBe(
      "https://hackclub.rsvp/my-meetup",
    );
  });

  it("uses a custom root domain", () => {
    expect(
      eventUrl({ kind: "ysws", slug: "my-ysws" }, "dev.hackclub.rsvp"),
    ).toBe("https://dev.hackclub.rsvp/my-ysws");
  });
});

describe("eventUrl: sub-RSVP", () => {
  it("is a path under its program", () => {
    expect(
      eventUrl({ kind: "irl", slug: "kickoff", parentSlug: "my-ysws" }),
    ).toBe("https://hackclub.rsvp/my-ysws/kickoff");
  });

  it("treats a missing or null parentSlug as a top-level event", () => {
    expect(eventUrl({ kind: "ysws", slug: "kickoff", parentSlug: null })).toBe(
      "https://hackclub.rsvp/kickoff",
    );
  });
});

describe("eventKey and parseEventKey", () => {
  it("names a top-level event by its slug", () => {
    expect(eventKey({ slug: "my-ysws" })).toBe("my-ysws");
    expect(eventKey({ slug: "my-ysws", parentSlug: null })).toBe("my-ysws");
    expect(parseEventKey("my-ysws")).toEqual({ slug: "my-ysws", sub: null });
  });

  it("names a sub-RSVP by its program and its own slug", () => {
    const key = eventKey({ slug: "kickoff", parentSlug: "my-ysws" });
    expect(key).toBe("my-ysws.kickoff");
    expect(parseEventKey(key)).toEqual({ slug: "my-ysws", sub: "kickoff" });
  });

  it.each([
    ["a third part", "my-ysws.kickoff.more"],
    ["an empty sub-RSVP", "my-ysws."],
    ["an empty program", ".kickoff"],
    ["nothing", ""],
    ["a reserved program name", "dashboard.kickoff"],
    ["a sub-RSVP named like a page", "my-ysws.settings"],
    ["a slash", "my-ysws/kickoff"],
    ["capitals", "My-YSWS.kickoff"],
  ])("rejects %s", (_name, key) => {
    expect(parseEventKey(key)).toBeNull();
  });
});

describe("subRsvpUrl", () => {
  it("is a path under the program's address", () => {
    expect(subRsvpUrl({ slug: "my-ysws" }, { slug: "kickoff" })).toBe(
      "https://hackclub.rsvp/my-ysws/kickoff",
    );
  });

  it("follows the program onto its custom domain, with no program slug", () => {
    const parent = { slug: "my-ysws", customHost: "rsvp.theirysws.org" };
    expect(subRsvpUrl(parent, { slug: "kickoff" })).toBe(
      "https://rsvp.theirysws.org/kickoff",
    );
    expect(
      eventUrl({
        kind: "ysws",
        slug: "kickoff",
        parentSlug: "my-ysws",
        customHost: "rsvp.theirysws.org",
      }),
    ).toBe("https://rsvp.theirysws.org/kickoff");
  });
});

describe("eventUrl: custom domain", () => {
  it("uses the custom domain, with no slug in the path", () => {
    expect(
      eventUrl({
        kind: "irl",
        slug: "my-meetup",
        customHost: "rsvp.theirysws.org",
      }),
    ).toBe("https://rsvp.theirysws.org");
  });

  it("wins over a custom root domain", () => {
    expect(
      eventUrl(
        { kind: "irl", slug: "my-meetup", customHost: "rsvp.theirysws.org" },
        "dev.hackclub.rsvp",
      ),
    ).toBe("https://rsvp.theirysws.org");
  });

  it.each([[null], [undefined], [""]])(
    "falls back to the root domain when customHost is %j",
    (customHost) => {
      expect(eventUrl({ kind: "irl", slug: "my-meetup", customHost })).toBe(
        "https://hackclub.rsvp/my-meetup",
      );
    },
  );

  it("has no trailing slash, so sub-links can be appended", () => {
    const url = eventUrl({
      kind: "irl",
      slug: "my-meetup",
      customHost: "rsvp.theirysws.org",
    });
    expect(`${url}/calendar.ics`).toBe(
      "https://rsvp.theirysws.org/calendar.ics",
    );
  });
});

describe("unfurlUrl", () => {
  it("lives on the apex domain", () => {
    expect(unfurlUrl("my-ysws")).toBe("https://hackclub.rsvp/my-ysws");
  });
});

describe("slugify", () => {
  it.each([
    ["My Event 2026", "my-event-2026"],
    ["  Hello,   World!  ", "hello-world"],
    ["Café Hack Night", "cafe-hack-night"],
    ["a--b__c", "a-b-c"],
    ["---abc---", "abc"],
    [
      "Summer of Making: Launch Party (NYC)",
      "summer-of-making-launch-party-nyc",
    ],
  ])("turns %j into %j", (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });

  it("returns an empty string when nothing usable is left", () => {
    expect(slugify("!!!")).toBe("");
    expect(slugify("日本語")).toBe("");
    expect(slugify("")).toBe("");
  });

  it("caps the slug at 40 characters", () => {
    expect(slugify("a".repeat(30) + " " + "b".repeat(30))).toBe(
      "a".repeat(30) + "-" + "b".repeat(9),
    );
  });

  it("never leaves a trailing hyphen after cutting at 40", () => {
    expect(slugify("a".repeat(39) + " bbb")).toBe("a".repeat(39));
  });

  it("produces something validateSlug accepts for a normal title", () => {
    expect(validateSlug(slugify("Boston Hack Night"))).toEqual({ ok: true });
  });
});

describe("logoUrl", () => {
  const event = {
    kind: "ysws" as const,
    slug: "my-ysws",
    logoKey: "logos/12/ab12cd34ef56ab78.png",
  };

  it("is under the event's public address, without the storage path", () => {
    expect(logoUrl(event)).toBe(
      "https://hackclub.rsvp/my-ysws/logo/ab12cd34ef56ab78.png",
    );
    expect(logoUrl({ ...event, customHost: "rsvp.theirysws.org" })).toBe(
      "https://rsvp.theirysws.org/logo/ab12cd34ef56ab78.png",
    );
  });

  it("is null without a logo", () => {
    expect(logoUrl({ ...event, logoKey: null })).toBeNull();
  });

  it("has a font counterpart", () => {
    const withFont = { ...event, fontKey: "fonts/12/ab12cd34ef56ab78.woff2" };
    expect(fontUrl(withFont)).toBe(
      "https://hackclub.rsvp/my-ysws/font/ab12cd34ef56ab78.woff2",
    );
    expect(fontUrl({ ...event, fontKey: null })).toBeNull();
  });
});

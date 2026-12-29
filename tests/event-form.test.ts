import { describe, expect, it } from "vitest";
import type { PublicEvent } from "@/lib/events";
import {
  eventFormValues,
  mergeEventForm,
  parseEventChanges,
} from "@/lib/event-form";
import { DEFAULT_THEME } from "@/lib/theme";

const event: PublicEvent = {
  id: 1,
  orgId: 1,
  parentId: null,
  slug: "counterspell",
  title: "Counterspell",
  kind: "irl",
  description: "Game jam",
  startsAt: new Date("2026-11-21T14:00:00Z"),
  endsAt: new Date("2026-11-22T22:00:00Z"),
  timezone: "America/New_York",
  locationDisplay: "Brooklyn, NY",
  onlineUrl: null,
  website: null,
  capacity: 120,
  cancelled: false,
  orgName: "Hack Club",
  slackChannelId: "C0EVENTS1",
  requiresVerification: false,
  feedbackEnabled: true,
  listed: true,
  rsvpsOpenAt: null,
  rsvpsCloseAt: null,
  theme: DEFAULT_THEME,
  questions: [],
  logoKey: null,
  fontKey: null,
  customHost: null,
  subsRequireParent: false,
  parentSlug: null,
  parentTitle: null,
  parentLogoKey: null,
  published: true,
};

const valid = {
  title: "Counterspell",
  startsLocal: "2026-11-21T09:00",
  endsLocal: "2026-11-22T17:00",
  timezone: "America/New_York",
  capacity: "120",
  website: "",
  onlineUrl: "",
  locationDisplay: "Brooklyn, NY",
  description: "",
};

function error(values: Record<string, string>) {
  const result = parseEventChanges(values, "irl");
  return result.ok ? null : result.error;
}

function field(values: Record<string, string>) {
  const result = parseEventChanges(values, "irl");
  return result.ok ? null : result.field;
}

describe("eventFormValues", () => {
  it("fills the form from the event in its own timezone", () => {
    expect(eventFormValues(event)).toEqual({
      title: "Counterspell",
      startsLocal: "2026-11-21T09:00",
      endsLocal: "2026-11-22T17:00",
      timezone: "America/New_York",
      capacity: "120",
      website: "",
      onlineUrl: "",
      locationDisplay: "Brooklyn, NY",
      description: "Game jam",
      slackChannel: "C0EVENTS1",
      requiresVerification: "",
      feedbackEnabled: "on",
      listed: "on",
      subsRequireParent: "",
      rsvpsOpenLocal: "",
      rsvpsCloseLocal: "",
    });
  });

  it("leaves optional fields empty", () => {
    const values = eventFormValues({
      ...event,
      endsAt: null,
      capacity: null,
      description: null,
    });
    expect(values.endsLocal).toBe("");
    expect(values.capacity).toBe("");
    expect(values.description).toBe("");
  });

  it("round-trips through parseEventChanges", () => {
    const result = parseEventChanges(eventFormValues(event), event.kind);
    expect(result).toEqual({
      ok: true,
      changes: {
        title: "Counterspell",
        description: "Game jam",
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        timezone: "America/New_York",
        capacity: 120,
        website: null,
        onlineUrl: null,
        locationDisplay: "Brooklyn, NY",
        slackChannelId: "C0EVENTS1",
        requiresVerification: false,
        feedbackEnabled: true,
        listed: true,
        rsvpsOpenAt: null,
        rsvpsCloseAt: null,
        // An IRL event has no sub-RSVPs, so its form never changes this.
        subsRequireParent: undefined,
      },
    });
  });

  it("carries a program's RSVP-here-first setting both ways", () => {
    const program = { ...event, kind: "ysws" as const };
    const on = eventFormValues({ ...program, subsRequireParent: true });
    expect(on.subsRequireParent).toBe("on");
    const parse = (values: Record<string, string>) => {
      const result = parseEventChanges(values, "ysws");
      return result.ok ? result.changes.subsRequireParent : result.error;
    };
    expect(parse(on)).toBe(true);
    // An unticked box is simply absent from the submitted form.
    expect(parse(eventFormValues(program))).toBe(false);
  });
});

describe("mergeEventForm", () => {
  const saved = eventFormValues(event);

  it("keeps fields the form didn't send", () => {
    const merged = mergeEventForm(saved, {
      fields: "capacity",
      capacity: "80",
    });
    expect(merged.capacity).toBe("80");
    expect(merged.title).toBe("Counterspell");
    expect(merged.feedbackEnabled).toBe("on");
    expect(merged.listed).toBe("on");
  });

  it("clears a listed checkbox the browser left out", () => {
    const merged = mergeEventForm(saved, {
      fields: "slackChannel,feedbackEnabled",
      slackChannel: "C0EVENTS1",
    });
    expect(merged.feedbackEnabled).toBe("");
    expect(merged.slackChannel).toBe("C0EVENTS1");
    expect(mergeEventForm(saved, { fields: "listed" }).listed).toBe("");
  });

  it("changes nothing it wasn't told about", () => {
    expect(mergeEventForm(saved, { title: "New" })).toEqual({
      ...saved,
      title: "New",
    });
  });
});

describe("parseEventChanges", () => {
  it("holds callers that aren't the form to the form's lengths", () => {
    for (const [field, max] of [
      ["title", 120],
      ["description", 4000],
      ["locationDisplay", 160],
    ] as const) {
      const at = (length: number) =>
        parseEventChanges({ ...valid, [field]: "a".repeat(length) }, "irl");
      expect(at(max).ok, field).toBe(true);
      expect(at(max + 1)).toMatchObject({ ok: false, field });
    }
    // The browser sends each of these line breaks as two characters.
    const lines = "a\r\n".repeat(1999) + "aa";
    expect(parseEventChanges({ ...valid, description: lines }, "irl").ok).toBe(
      true,
    );
  });

  it("trims and empties optional fields to null", () => {
    const result = parseEventChanges(
      { ...valid, endsLocal: "", capacity: " ", locationDisplay: "  " },
      "irl",
    );
    expect(result.ok && result.changes).toMatchObject({
      endsAt: null,
      capacity: null,
      locationDisplay: null,
    });
  });

  it("requires a title", () => {
    expect(error({ ...valid, title: "   " })).toBe("Give the event a title.");
  });

  it("requires a valid start", () => {
    expect(error({ ...valid, startsLocal: "" })).toMatch(/start time/);
  });

  it("lets a YSWS program leave the start empty, with or without an end", () => {
    const noDates = parseEventChanges(
      { ...valid, startsLocal: "", endsLocal: "" },
      "ysws",
    );
    expect(noDates.ok && noDates.changes.startsAt).toBeNull();

    const deadline = parseEventChanges({ ...valid, startsLocal: "" }, "ysws");
    expect(deadline.ok && deadline.changes.endsAt).toEqual(
      new Date("2026-11-22T22:00:00Z"),
    );
  });

  it("still rejects an invalid YSWS start", () => {
    const result = parseEventChanges({ ...valid, startsLocal: "nope" }, "ysws");
    expect(result.ok ? null : result.field).toBe("startsLocal");
  });

  it("leaves the start field empty for an event without one", () => {
    expect(
      eventFormValues({ ...event, kind: "ysws", startsAt: null }).startsLocal,
    ).toBe("");
  });

  it("rejects an end before the start", () => {
    expect(error({ ...valid, endsLocal: "2026-11-21T08:00" })).toBe(
      "The event has to end after it starts.",
    );
  });

  it("rejects a bad capacity", () => {
    for (const capacity of ["0", "-3", "2.5", "abc", "100001"]) {
      expect(error({ ...valid, capacity })).toMatch(/Capacity/);
    }
  });

  it("rejects non-http links", () => {
    expect(error({ ...valid, onlineUrl: "javascript:alert(1)" })).toMatch(
      /link/,
    );
  });

  it("keeps only the fields that apply to the event's kind", () => {
    const values = {
      ...valid,
      website: "https://example.com",
      onlineUrl: "https://meet.example.com",
    };
    const irl = parseEventChanges(values, "irl");
    const ysws = parseEventChanges(values, "ysws");
    expect(irl.ok && irl.changes).toMatchObject({
      website: null,
      onlineUrl: "https://meet.example.com/",
    });
    expect(ysws.ok && ysws.changes).toMatchObject({
      website: "https://example.com/",
      onlineUrl: null,
      locationDisplay: null,
    });
  });

  it("reads times in the chosen timezone", () => {
    const result = parseEventChanges(
      { ...valid, timezone: "Europe/London", endsLocal: "" },
      "irl",
    );
    expect(result.ok && result.changes.startsAt).toEqual(
      new Date("2026-11-21T09:00:00Z"),
    );
  });

  it("rejects a timezone that doesn't exist, even with no start time", () => {
    const withStart = parseEventChanges(
      { ...valid, timezone: "new york" },
      "irl",
    );
    expect(withStart).toEqual({
      ok: false,
      field: "timezone",
      error: "Pick a real timezone, like America/New_York.",
    });
    const noStart = parseEventChanges(
      { ...valid, timezone: "Mars/Olympus", startsLocal: "", endsLocal: "" },
      "ysws",
    );
    expect(!noStart.ok && noStart.field).toBe("timezone");
  });

  it("still treats an empty timezone as UTC", () => {
    const result = parseEventChanges(
      { ...valid, timezone: "", endsLocal: "" },
      "irl",
    );
    expect(result.ok && result.changes.startsAt).toEqual(
      new Date("2026-11-21T09:00:00Z"),
    );
  });

  it("reads the RSVP dates in the event's timezone, and back", () => {
    const dates = {
      rsvpsOpenLocal: "2026-11-01T18:00",
      rsvpsCloseLocal: "2026-11-20T18:00",
    };
    const result = parseEventChanges({ ...valid, ...dates }, "irl");
    if (!result.ok) throw new Error(result.error);
    expect(result.changes.rsvpsOpenAt).toEqual(
      new Date("2026-11-01T23:00:00Z"),
    );
    expect(eventFormValues({ ...event, ...result.changes })).toMatchObject(
      dates,
    );
  });

  it("refuses RSVP dates that could never let anyone in", () => {
    const rsvps = (open: string, close = "", extra = {}) =>
      field({
        ...valid,
        ...extra,
        rsvpsOpenLocal: open,
        rsvpsCloseLocal: close,
      });
    expect(rsvps("nope")).toBe("rsvpsOpenLocal");
    expect(rsvps("", "nope")).toBe("rsvpsCloseLocal");
    expect(rsvps("2026-11-02T09:00", "2026-11-02T09:00")).toBe(
      "rsvpsCloseLocal",
    );
    // At or after the end; and with no end, at or after the start.
    expect(rsvps("2026-11-22T17:00")).toBe("rsvpsOpenLocal");
    expect(rsvps("2026-11-21T09:00", "", { endsLocal: "" })).toBe(
      "rsvpsOpenLocal",
    );
    expect(rsvps("2026-11-21T10:00")).toBeNull();
  });

  it("names the field that failed", () => {
    expect(field({ ...valid, title: "" })).toBe("title");
    expect(field({ ...valid, startsLocal: "nope" })).toBe("startsLocal");
    expect(field({ ...valid, endsLocal: "2026-11-20T09:00" })).toBe(
      "endsLocal",
    );
    expect(field({ ...valid, capacity: "0" })).toBe("capacity");
    expect(field({ ...valid, website: "ftp://x" })).toBe("website");
    expect(field({ ...valid, onlineUrl: "ftp://x" })).toBe("onlineUrl");
    expect(field({ ...valid, slackChannel: "general" })).toBe("slackChannel");
  });

  it("stores the Slack channel as an ID, or null when empty", () => {
    const link = parseEventChanges(
      {
        ...valid,
        slackChannel: "https://hackclub.slack.com/archives/C0123ABCD",
      },
      "irl",
    );
    expect(link.ok && link.changes.slackChannelId).toBe("C0123ABCD");
    const empty = parseEventChanges({ ...valid, slackChannel: " " }, "irl");
    expect(empty.ok && empty.changes.slackChannelId).toBeNull();
    const missing = parseEventChanges(valid, "irl");
    expect(missing.ok && missing.changes.slackChannelId).toBeNull();
  });
});

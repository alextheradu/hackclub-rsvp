import { describe, expect, it } from "vitest";
import type { EventKind } from "@/lib/slug";
import {
  capacityTone,
  groupEvents,
  isLive,
  nestEvents,
  parseEventTab,
} from "@/lib/event-list";

const NOW = new Date("2026-11-03T12:00:00Z");
const hours = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

function ev(
  name: string,
  startsAt: Date | null,
  endsAt: Date | null = null,
  cancelled = false,
) {
  const kind: EventKind = "irl";
  return { name, kind, parentId: null, startsAt, endsAt, cancelled };
}

describe("parseEventTab", () => {
  it("defaults to upcoming for anything unknown", () => {
    expect(parseEventTab(undefined)).toBe("upcoming");
    expect(parseEventTab("nope")).toBe("upcoming");
    expect(parseEventTab(["past"])).toBe("upcoming");
    expect(parseEventTab("past")).toBe("past");
    expect(parseEventTab("cancelled")).toBe("cancelled");
  });
});

describe("groupEvents", () => {
  it("splits upcoming, past and cancelled", () => {
    const groups = groupEvents(
      [
        ev("future", hours(48)),
        ev("old", hours(-72), hours(-70)),
        ev("gone", hours(24), null, true),
        ev("happening", hours(-1), hours(3)),
      ],
      NOW,
    );
    expect(groups.upcoming.map((e) => e.name)).toEqual(["happening", "future"]);
    expect(groups.past.map((e) => e.name)).toEqual(["old"]);
    expect(groups.cancelled.map((e) => e.name)).toEqual(["gone"]);
  });

  it("keeps an event with no end time upcoming for 12 hours after it starts", () => {
    const groups = groupEvents(
      [ev("recent", hours(-11)), ev("stale", hours(-13))],
      NOW,
    );
    expect(groups.upcoming.map((e) => e.name)).toEqual(["recent"]);
    expect(groups.past.map((e) => e.name)).toEqual(["stale"]);
  });

  it("keeps a running YSWS with no end date upcoming, but not its own events", () => {
    const program = { ...ev("program", hours(-500)), kind: "ysws" as const };
    const kickoff = { ...program, name: "kickoff", parentId: 1 };
    const groups = groupEvents([program, kickoff], NOW);
    expect(groups.upcoming.map((e) => e.name)).toEqual(["program"]);
    expect(groups.past.map((e) => e.name)).toEqual(["kickoff"]);
  });

  it("orders past and cancelled most recent first", () => {
    const groups = groupEvents(
      [
        ev("p1", hours(-200), hours(-199)),
        ev("p2", hours(-50), hours(-49)),
        ev("c1", hours(-10), null, true),
        ev("c2", hours(100), null, true),
      ],
      NOW,
    );
    expect(groups.past.map((e) => e.name)).toEqual(["p2", "p1"]);
    expect(groups.cancelled.map((e) => e.name)).toEqual(["c2", "c1"]);
  });

  it("keeps undated events upcoming, after dated ones, in their original order", () => {
    const groups = groupEvents(
      [ev("draft1", null), ev("later", hours(48)), ev("draft2", null)],
      NOW,
    );
    expect(groups.upcoming.map((e) => e.name)).toEqual([
      "later",
      "draft1",
      "draft2",
    ]);
  });

  it("moves an event with only an end date to past once the end passes", () => {
    const groups = groupEvents(
      [ev("open", null, hours(5)), ev("closed", null, hours(-5))],
      NOW,
    );
    expect(groups.upcoming.map((e) => e.name)).toEqual(["open"]);
    expect(groups.past.map((e) => e.name)).toEqual(["closed"]);
  });

  it("treats an event ending exactly now as past", () => {
    const groups = groupEvents([ev("edge", hours(-2), NOW)], NOW);
    expect(groups.past).toHaveLength(1);
  });
});

describe("isLive", () => {
  it("is true only between start and end of a non-cancelled event", () => {
    expect(isLive(ev("a", hours(-1), hours(1)), NOW)).toBe(true);
    expect(isLive(ev("b", hours(1), hours(2)), NOW)).toBe(false);
    expect(isLive(ev("c", hours(-3), hours(-1)), NOW)).toBe(false);
    expect(isLive(ev("d", hours(-1), hours(1), true), NOW)).toBe(false);
  });

  it("is true for a YSWS with no end date from its start on", () => {
    const program = { ...ev("p", hours(-500)), kind: "ysws" as const };
    expect(isLive(program, NOW)).toBe(true);
    expect(isLive({ ...program, startsAt: hours(1) }, NOW)).toBe(false);
  });

  it("is never true for an event without a start", () => {
    expect(isLive(ev("e", null, hours(1)), NOW)).toBe(false);
    expect(isLive(ev("f", null), NOW)).toBe(false);
  });
});

describe("capacityTone", () => {
  it("is open with no limit or under 80%", () => {
    expect(capacityTone(500, null)).toBe("open");
    expect(capacityTone(7, 10)).toBe("open");
  });

  it("is filling from 80% and full at capacity", () => {
    expect(capacityTone(8, 10)).toBe("filling");
    expect(capacityTone(10, 10)).toBe("full");
  });
});

describe("nestEvents", () => {
  const row = (id: number, parentId: number | null, startsAt: Date | null) => ({
    id,
    parentId,
    startsAt,
  });

  it("puts sub-RSVPs under their program and off the top level", () => {
    const nested = nestEvents([
      row(1, null, hours(48)),
      row(2, 1, hours(24)),
      row(3, null, hours(72)),
      row(4, 3, hours(80)),
      row(5, 1, hours(30)),
    ]);
    expect(nested.map((e) => e.id)).toEqual([1, 3]);
    expect(nested[0].subs.map((e) => e.id)).toEqual([2, 5]);
    expect(nested[1].subs.map((e) => e.id)).toEqual([4]);
  });

  it("shows a sub-RSVP on its own when its program isn't in the list", () => {
    const nested = nestEvents([row(2, 1, hours(24)), row(3, null, hours(72))]);
    expect(nested.map((e) => e.id)).toEqual([2, 3]);
  });

  it("orders a program's sub-RSVPs soonest first, undated last", () => {
    const [program] = nestEvents([
      row(1, null, null),
      row(2, 1, null),
      row(3, 1, hours(50)),
      row(4, 1, hours(5)),
    ]);
    expect(program.subs.map((e) => e.id)).toEqual([4, 3, 2]);
  });

  it("gives an event with no sub-RSVPs an empty list", () => {
    expect(nestEvents([row(1, null, hours(1))])[0].subs).toEqual([]);
  });

  it("keeps the events' other fields, so they can still be grouped by tab", () => {
    const nested = nestEvents([
      { ...ev("old", hours(-72), hours(-70)), id: 1, parentId: null },
      { ...ev("later-sub", hours(48)), id: 2, parentId: 1 },
    ]);
    const groups = groupEvents(nested, NOW);
    // The sub-RSVP is still upcoming, but it stays with its program.
    expect(groups.upcoming).toEqual([]);
    expect(groups.past[0].subs.map((e) => e.name)).toEqual(["later-sub"]);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ListedEvents } from "@/app/events/ListedEvents";
import type { ListedEvent } from "@/lib/events";

const NOW = new Date("2026-12-29T17:00:00Z");

const event = (extra: Partial<ListedEvent> = {}): ListedEvent => ({
  id: 1,
  slug: "counterspell-nyc",
  title: "Counterspell NYC",
  kind: "irl",
  startsAt: new Date("2027-01-10T18:00:00Z"),
  endsAt: null,
  timezone: "America/New_York",
  locationDisplay: "Brooklyn, NY",
  orgName: "Hack Club NYC",
  ...extra,
});

const html = (...events: ListedEvent[]) =>
  renderToStaticMarkup(createElement(ListedEvents, { events, now: NOW }));
const text = (...events: ListedEvent[]) =>
  html(...events)
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|");

it("links each event with its date, place and host", () => {
  expect(html(event())).toContain(
    'href="https://hackclub.rsvp/counterspell-nyc"',
  );
  expect(text(event())).toBe(
    "|Jan 10|Sun 1:00 PM EST|Counterspell NYC|Hack Club NYC|Brooklyn, NY|",
  );
});

it("says now for one that has started, and until when", () => {
  const startsAt = new Date("2026-12-01T18:00:00Z");
  const program = event({ kind: "ysws", startsAt, locationDisplay: null });
  expect(text(program)).toBe("|Now|Counterspell NYC|Hack Club NYC|");
  const endsAt = new Date("2027-03-02T03:00:00Z");
  // Still March 1 where the event is.
  expect(text({ ...program, endsAt })).toContain("|Now|Until Mar 1|");
});

it("copes with no date, and names the year of one far away", () => {
  expect(text(event({ startsAt: null }))).toContain("|TBA|Counterspell NYC|");
  const endsAt = new Date("2027-03-01T18:00:00Z");
  expect(text(event({ startsAt: null, endsAt }))).toMatch(
    /^\|Until Mar 1\|Counterspell NYC\|/,
  );
  const startsAt = new Date("2027-12-30T18:00:00Z");
  expect(text(event({ startsAt }))).toContain("|Dec 30, 2027|Thu 1:00 PM EST|");
});

it("says so when nothing is listed", () => {
  expect(text()).toBe("|No events right now.|");
});

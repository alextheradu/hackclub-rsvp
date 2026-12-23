import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MyRsvpsView } from "@/app/dashboard/rsvps/MyRsvps";
import type { MyRsvp } from "@/lib/rsvps";

const now = new Date("2027-01-10T12:00:00Z");

const rsvp = (over: Partial<MyRsvp> = {}): MyRsvp => ({
  slug: "hack-night",
  title: "Hack Night",
  kind: "irl",
  parentId: null,
  startsAt: new Date("2027-01-15T23:00:00Z"),
  endsAt: null,
  timezone: "America/New_York",
  status: "confirmed",
  cancelled: false,
  parentSlug: null,
  ...over,
});

const html = (rsvps: MyRsvp[]) =>
  renderToStaticMarkup(createElement(MyRsvpsView, { rsvps, now }));

describe("MyRsvpsView", () => {
  it("shows the title, date and status, linked to the event page", () => {
    const out = html([rsvp()]);
    expect(out).toContain("Hack Night");
    expect(out).toContain("Fri, Jan 15");
    expect(out).toContain("Going");
    expect(out).toContain('href="https://hackclub.rsvp/hack-night"');
  });

  it("says Waitlist for someone waiting", () => {
    const out = html([rsvp({ status: "waitlisted" })]);
    expect(out).toContain("Waitlist");
    expect(out).not.toContain("Going");
  });

  it("links a sub-RSVP under its program", () => {
    const out = html([
      rsvp({
        slug: "kickoff",
        kind: "ysws",
        parentId: 1,
        parentSlug: "remixed",
      }),
    ]);
    expect(out).toContain('href="https://hackclub.rsvp/remixed/kickoff"');
  });

  it("leaves out events that are over or cancelled", () => {
    const out = html([
      rsvp({ title: "Old One", startsAt: new Date("2027-01-01T00:00:00Z") }),
      rsvp({ title: "Called Off", cancelled: true }),
    ]);
    expect(out).not.toContain("Old One");
    expect(out).not.toContain("Called Off");
    expect(out).toContain("Nothing coming up.");
  });

  it("keeps a running YSWS with no end date", () => {
    const out = html([
      rsvp({
        title: "Remixed",
        kind: "ysws",
        startsAt: new Date("2026-12-01T00:00:00Z"),
      }),
    ]);
    expect(out).toContain("Remixed");
  });

  it("escapes titles", () => {
    expect(html([rsvp({ title: "<b>hi</b>" })])).not.toContain("<b>hi</b>");
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EventListView } from "@/app/dashboard/_components/EventList";
import { OverviewView } from "@/app/dashboard/events/[slug]/_components/OverviewView";
import type { PublicEvent } from "@/lib/events";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

type Props = Parameters<typeof OverviewView>[0];

const overview = (published: boolean, sources: Props["sources"] = []) =>
  renderToStaticMarkup(
    createElement(OverviewView, {
      event: {
        slug: "party",
        kind: "irl",
        parentSlug: null,
        customHost: null,
        capacity: 5,
        cancelled: false,
        published,
        timezone: "UTC",
      } as unknown as PublicEvent,
      counts: { confirmedCount: 0, waitlistedCount: 0 },
      recent: [],
      timeline: [],
      feedback: { count: 0, average: null, latest: [] },
      subs: null,
      views: {
        visitors: 0,
        droppedOut: 0,
        rsvpsSinceFirstView: 0,
      } as Props["views"],
      sources,
      now: new Date("2026-12-29T00:00:00Z"),
    }),
  );

describe("OverviewView", () => {
  it("offers a draft to look at, not to hand out or count", () => {
    const draft = overview(false);
    expect(draft).toContain("Preview");
    expect(draft).not.toMatch(/Copy link|Going|Visitors|No RSVPs yet/);
  });

  it("has the link and the numbers once it's published", () => {
    const live = overview(true);
    for (const text of ["Copy link", "Going", "Visitors", "No RSVPs yet"])
      expect(live).toContain(text);
  });

  it("lists sources once there is one", () => {
    expect(overview(true)).not.toContain("Sources");
    const out = overview(true, [
      { ref: "slack", visitors: 12, rsvps: 5 },
      { ref: "poster", visitors: 1, rsvps: 0 },
      // The Slack button RSVPs without opening the page.
      { ref: "button", visitors: 0, rsvps: 1 },
    ]).replace(/<[^>]+>/g, "|");
    expect(out).toMatch(
      /Sources\|+slack\|+12 visitors · 5 RSVPs\|+poster\|+1 visitor · 0 RSVPs\|+button\|+1 RSVP\|/,
    );
  });
});

it("points someone with no events at their RSVPs", () => {
  const empty = renderToStaticMarkup(
    createElement(EventListView, {
      events: [],
      tab: "upcoming",
      now: new Date(),
    }),
  );
  expect(empty).toContain('href="/dashboard/rsvps"');
  expect(empty).not.toContain("/dashboard/events/new");
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EventListView } from "@/app/dashboard/_components/EventList";
import { OverviewView } from "@/app/dashboard/events/[slug]/_components/OverviewView";
import type { PublicEvent } from "@/lib/events";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const overview = (published: boolean) =>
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
      } as Parameters<typeof OverviewView>[0]["views"],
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

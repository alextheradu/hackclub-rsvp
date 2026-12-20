import { describe, expect, it } from "vitest";
import type { PublicEvent } from "@/lib/events";
import {
  eventPreviewUrl,
  homePreviewUrl,
  previewVersion,
} from "@/lib/link-preview";
import { DEFAULT_THEME } from "@/lib/theme";

function event(overrides: Partial<PublicEvent> = {}): PublicEvent {
  return {
    slug: "hack-night",
    title: "Hack Night",
    orgName: "Club",
    startsAt: new Date("2027-01-10T23:00:00Z"),
    endsAt: null,
    timezone: "America/New_York",
    cancelled: false,
    theme: DEFAULT_THEME,
    logoKey: null,
    parentSlug: null,
    parentTitle: null,
    parentLogoKey: null,
    ...overrides,
  } as PublicEvent;
}

describe("previewVersion", () => {
  it("is the same for the same card", () => {
    expect(previewVersion(event())).toBe(previewVersion(event()));
    expect(previewVersion(event())).toMatch(/^[0-9a-f]{10}$/);
  });

  it("changes when anything drawn on the card changes", () => {
    const base = previewVersion(event());
    expect(previewVersion(event({ title: "Hack Night 2" }))).not.toBe(base);
    expect(
      previewVersion(event({ theme: { ...DEFAULT_THEME, accent: "#00ff00" } })),
    ).not.toBe(base);
    expect(previewVersion(event({ logoKey: "logos/1/a.png" }))).not.toBe(base);
    expect(previewVersion(event({ cancelled: true }))).not.toBe(base);
  });
});

describe("eventPreviewUrl", () => {
  it("points at the root domain's image route, with the version", () => {
    const sub = event({
      slug: "kickoff",
      parentSlug: "program",
      parentTitle: "Program",
    });
    expect(eventPreviewUrl(sub, "hackclub.rsvp")).toBe(
      `https://hackclub.rsvp/api/og/event/program.kickoff?v=${previewVersion(sub)}`,
    );
  });
});

describe("homePreviewUrl", () => {
  it("points at the landing image", () => {
    expect(homePreviewUrl("hackclub.rsvp")).toBe(
      "https://hackclub.rsvp/api/og/home",
    );
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RsvpAction } from "@/app/e/[slug]/RsvpAction";
import type { Question } from "@/lib/questions";
import type { RsvpButtonState } from "@/lib/rsvp-state";

vi.mock("@/app/e/[slug]/actions", () => ({
  cancelAction: async () => {},
  notificationsAction: async () => {},
  rsvpAction: async () => ({ message: null }),
  updateAnswersAction: async () => ({ message: null }),
}));

const questions: Question[] = [
  { id: "diet", label: "Diet", type: "text", required: true, options: [] },
  {
    id: "size",
    label: "Shirt",
    type: "select",
    required: false,
    options: ["S", "M"],
  },
  { id: "bus", label: "Bus", type: "checkbox", required: false, options: [] },
];

type Props = Parameters<typeof RsvpAction>[0];

const html = (
  state: RsvpButtonState,
  savedAnswers: Record<string, string> | null = null,
  props: Partial<Props> = {},
) =>
  renderToStaticMarkup(
    createElement(RsvpAction, {
      slug: "party",
      sub: null,
      parent: null,
      state,
      opens: null,
      ended: false,
      leavingEndsSubs: false,
      capacity: null,
      confirmedCount: 1,
      waitlistedCount: 0,
      buttonLabel: null,
      showCount: false,
      countdown: null,
      verifiedOnly: false,
      muted: false,
      reachable: true,
      questions,
      savedAnswers,
      title: "Party",
      url: "https://hackclub.rsvp/party",
      calendarUrl: "https://hackclub.rsvp/party/calendar.ics",
      source: null,
      ...props,
    }),
  );

const FULL = { capacity: 3, confirmedCount: 3, showCount: true };

describe("RsvpAction before RSVPing", () => {
  it("says a full event means the waitlist, signed in or not", () => {
    for (const state of ["full", "signed_out"] as const) {
      const out = html(state, null, { ...FULL, buttonLabel: "I'm in" });
      expect(out).toContain(">Join waitlist</button>");
    }
    expect(
      html("signed_out", null, { ...FULL, capacity: 4, buttonLabel: "Go" }),
    ).toContain(">Go</button>");
  });

  it("draws the bar only while there are spots to show", () => {
    expect(html("full", null, FULL)).not.toContain('role="meter"');
    expect(html("open", null, { ...FULL, capacity: 4 })).toContain(
      'role="meter"',
    );
  });
});

describe("RsvpAction once it's over", () => {
  it("only says so, whoever is looking", () => {
    for (const state of ["closed", "confirmed", "waitlisted"] as const) {
      const out = html(state, null, {
        ...FULL,
        capacity: 9,
        ended: true,
        countdown: "Ended",
      }).replace(/<[^>]+>/g, "\n");
      expect(out).toContain("This event has ended");
      expect(out).toContain("3 RSVPs");
      expect(out).toContain("Share");
      expect(out).not.toMatch(
        /left|going|^Ended$|closed|calendar|Cancel|Leave|Mute/m,
      );
    }
  });
});

describe("RsvpAction for someone without Slack", () => {
  const NOTE = "No Slack linked, so we can&#x27;t message you.";

  it("says they won't hear from us, instead of offering to mute it", () => {
    for (const state of ["confirmed", "waitlisted"] as const) {
      const out = html(state, null, { reachable: false });
      expect(out).toContain(NOTE);
      expect(out).not.toContain("Mute updates");
      expect(html(state)).not.toContain(NOTE);
      expect(html(state)).toContain("Mute updates");
    }
  });

  it("only once they're in", () => {
    expect(html("open", null, { reachable: false })).not.toContain(NOTE);
  });
});

describe("RsvpAction edit answers", () => {
  it("offers a closed form filled with the saved answers", () => {
    for (const state of ["confirmed", "waitlisted"] as const) {
      const out = html(state, { diet: "vegan", size: "M", bus: "on" });
      const form = out.match(/<details.*?<\/details>/)![0];
      expect(form).not.toMatch(/<details[^>]* open/);
      expect(form).toContain("Edit answers</summary>");
      expect(form).toContain('value="vegan"');
      expect(form).toMatch(
        /<option[^>]*value="M"[^>]*selected|selected[^>]*value="M"/,
      );
      expect(form).toMatch(/<input type="checkbox"[^>]*checked/);
      expect(form).toContain("Save answers");
    }
  });

  it("isn't there when the answers can't be changed", () => {
    expect(html("confirmed", null)).not.toContain("Edit answers");
    expect(html("open", null)).not.toContain("Edit answers");
  });
});

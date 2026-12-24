import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RosterView } from "@/app/dashboard/events/[slug]/_components/RosterView";
import type { PublicEvent } from "@/lib/events";
import type { RosterEntry } from "@/lib/roster";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/dashboard/events/[slug]/actions", () => ({
  broadcastAction: async () => {},
  deleteRsvpAction: async () => {},
  letInAction: async () => {},
  removeGuestAction: async () => {},
}));

const guest = (
  rsvpId: number,
  name: string,
  status: RosterEntry["status"],
): RosterEntry => ({
  rsvpId,
  name,
  email: null,
  slackId: null,
  avatarUrl: null,
  status,
  rsvpedAt: new Date("2026-12-01T00:00:00Z"),
  answers: {},
});

const buttons = (props: { canChange: boolean; canDelete?: boolean }) =>
  [
    ...renderToStaticMarkup(
      createElement(RosterView, {
        event: {
          slug: "hack-night",
          parentSlug: null,
          timezone: "UTC",
          questions: [],
        } as unknown as PublicEvent,
        filter: {},
        roster: [
          guest(1, "Ada", "confirmed"),
          guest(2, "Bob", "waitlisted"),
          guest(3, "Cy", "cancelled"),
        ],
        counts: { all: 3, confirmed: 1, waitlisted: 1, cancelled: 1 },
        recipients: null,
        ...props,
      }),
    ).matchAll(/<button[^>]*aria-label="([^"]*)"/g),
  ].map((match) => match[1].replaceAll("&#x27;", "'"));

describe("RosterView guest buttons", () => {
  it("lets waitlisted people in, and removes anyone still on the list", () => {
    expect(buttons({ canChange: true })).toEqual([
      "Remove Ada",
      "Remove Bob",
      "Let in Bob",
    ]);
  });

  it("has none once the list can't change", () => {
    expect(buttons({ canChange: false })).toEqual([]);
  });

  it("still lets a site admin delete any row", () => {
    expect(buttons({ canChange: false, canDelete: true })).toEqual([
      "Delete Ada's RSVP",
      "Delete Bob's RSVP",
      "Delete Cy's RSVP",
    ]);
  });
});

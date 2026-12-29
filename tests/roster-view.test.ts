import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RosterView } from "@/app/dashboard/events/[slug]/_components/RosterView";
import type { PublicEvent } from "@/lib/events";
import { parseQuestions } from "@/lib/questions";
import type { RosterEntry } from "@/lib/roster";
import type { RosterFilter } from "@/lib/roster-filter";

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

describe("RosterView answers", () => {
  const questions = parseQuestions([
    { id: "size", label: "Shirt size", type: "select", options: ["S", "XL"] },
  ]);
  const text = (filter: RosterFilter) =>
    renderToStaticMarkup(
      createElement(RosterView, {
        event: {
          slug: "hack-night",
          parentSlug: null,
          timezone: "UTC",
          questions,
        } as unknown as PublicEvent,
        filter,
        roster: [
          { ...guest(1, "Ada", "confirmed"), answers: { size: "XL" } },
          guest(2, "Bob", "waitlisted"),
        ],
        counts: { all: 2, confirmed: 1, waitlisted: 1, cancelled: 0 },
        recipients: {
          confirmed: 1,
          waitlisted: 1,
          answers: [
            {
              id: "size",
              label: "Shirt size",
              options: [
                { answer: "S", confirmed: 0, waitlisted: 2 },
                { answer: "XL", confirmed: 5, waitlisted: 1 },
              ],
            },
          ],
        },
        canChange: true,
      }),
    );

  it("shows what each person answered without opening anything", () => {
    expect(text({})).toMatch(/<summary[^>]*><span>XL<\/span>/);
  });

  it("totals each dropdown for the group being shown", () => {
    const totals = (filter: RosterFilter) =>
      text(filter)
        .match(/<dl[^>]*data-totals.*?<\/dl>/)?.[0]
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    expect(totals({})).toBe("Shirt size S 2 XL 6");
    expect(totals({ status: "confirmed" })).toBe("Shirt size S 0 XL 5");
    expect(totals({ status: "waitlisted" })).toBe("Shirt size S 2 XL 1");
    expect(totals({ status: "cancelled" })).toBeUndefined();
    expect(totals({ q: "ada" })).toBeUndefined();
  });

  it("marks only the people who aren't simply going", () => {
    expect(text({})).not.toContain(">Going</span>");
    expect(text({})).toContain(">Waitlist</span>");
  });
});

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

const html = (
  state: RsvpButtonState,
  savedAnswers: Record<string, string> | null,
) =>
  renderToStaticMarkup(
    createElement(RsvpAction, {
      slug: "party",
      sub: null,
      parent: null,
      state,
      opens: null,
      leavingEndsSubs: false,
      capacity: null,
      confirmedCount: 1,
      waitlistedCount: 0,
      buttonLabel: null,
      showCount: false,
      countdown: null,
      verifiedOnly: false,
      muted: false,
      questions,
      savedAnswers,
    }),
  );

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

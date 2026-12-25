import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BroadcastForm } from "@/app/dashboard/events/[slug]/BroadcastForm";

vi.mock("@/app/dashboard/events/[slug]/actions", () => ({
  broadcastAction: async () => ({ error: null, done: null }),
}));

const options = (confirmed: number, waitlisted: number) =>
  [
    ...renderToStaticMarkup(
      createElement(BroadcastForm, {
        slug: "hack-night",
        recipients: { confirmed, waitlisted },
      }),
    ).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g),
  ].map((match) => [match[1], match[2]]);

it("offers everyone first, then going or waitlist, with how many each is", () => {
  expect(options(3, 2)).toEqual([
    ["", "Everyone (5)"],
    ["confirmed", "Going (3)"],
    ["waitlisted", "Waitlist (2)"],
  ]);
});

it("asks nothing when there is only one group", () => {
  expect(options(3, 0)).toEqual([]);
  expect(options(0, 2)).toEqual([]);
});

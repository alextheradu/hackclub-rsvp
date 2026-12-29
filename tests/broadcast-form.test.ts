import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BroadcastForm } from "@/app/dashboard/events/[slug]/BroadcastForm";

vi.mock("@/app/dashboard/events/[slug]/actions", () => ({
  broadcastAction: async () => ({ error: null, done: null }),
}));

type Answers = Parameters<typeof BroadcastForm>[0]["recipients"]["answers"];

const render = (
  confirmed: number,
  waitlisted: number,
  answers: Answers = [],
) =>
  renderToStaticMarkup(
    createElement(BroadcastForm, {
      slug: "hack-night",
      recipients: { confirmed, waitlisted, answers },
    }),
  );

const options = (...args: Parameters<typeof render>) =>
  [
    ...render(...args).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g),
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

it("offers each dropdown's options under its question, with how many picked them", () => {
  const answers = [
    {
      id: "size",
      label: "Shirt size",
      options: [
        { answer: "S", confirmed: 0, waitlisted: 0 },
        { answer: "XL", confirmed: 2, waitlisted: 1 },
      ],
    },
  ];
  expect(options(3, 0, answers)).toEqual([
    ["", "Any"],
    ["size:S", "S (0)"],
    ["size:XL", "XL (3)"],
  ]);
  expect(render(3, 0, answers)).toContain('<optgroup label="Shirt size">');
});

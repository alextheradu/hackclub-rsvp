import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { NewEventForm } from "@/app/dashboard/events/new/NewEventForm";

vi.mock("@/app/dashboard/events/new/actions", () => ({
  createEventAction: async () => ({ values: {} }),
}));

const render = (initial?: Record<string, string>) =>
  renderToStaticMarkup(
    createElement(NewEventForm, {
      orgs: [
        { id: 1, name: "Club", slug: "club" },
        { id: 2, name: "Other", slug: "other" },
      ],
      root: "hackclub.rsvp",
      initial,
    }),
  );

const valueOf = (html: string, id: string) =>
  html
    .match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0]
    .match(/ value="([^"]*)"/)?.[1];

it("starts filled in when it duplicates an event, with empty dates", () => {
  const html = render({
    copy: "hack-night",
    kind: "irl",
    title: "Hack Night",
    description: "Bring a laptop",
    timezone: "America/New_York",
    capacity: "40",
    locationDisplay: "Brooklyn, NY",
    org: "2",
  });
  expect(html).toContain(
    '<input type="hidden" name="copy" value="hack-night"/>',
  );
  expect(valueOf(html, "title")).toBe("Hack Night");
  expect(valueOf(html, "timezone")).toBe("America/New_York");
  expect(valueOf(html, "capacity")).toBe("40");
  expect(valueOf(html, "locationDisplay")).toBe("Brooklyn, NY");
  expect(html).toContain("Bring a laptop</textarea>");
  expect(html).toContain('<option value="2" selected="">Other</option>');
  expect(valueOf(html, "startsLocal") ?? "").toBe("");
  expect(valueOf(html, "endsLocal") ?? "").toBe("");
});

it("starts empty otherwise", () => {
  const html = render();
  expect(html).not.toContain('name="copy"');
  expect(valueOf(html, "title") ?? "").toBe("");
  expect(html).toContain('<option value="1" selected="">Club</option>');
});

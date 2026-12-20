import { describe, expect, it } from "vitest";
import type { EventSummary } from "@/lib/events";
import {
  HOME_CANCEL_ACTION,
  HOME_EDIT_ACTION,
  HOME_EVENT_LIMIT,
  HOME_MESSAGE_ACTION,
  HOME_NEW_ACTION,
  HOME_PUBLISH_ACTION,
  homeView,
} from "@/lib/slack-home";

const ROOT = "hackclub.rsvp";
const NOW = new Date("2026-12-19T12:00:00Z");

let nextId = 1;
function event(overrides: Partial<EventSummary> = {}): EventSummary {
  const id = nextId++;
  return {
    id,
    parentId: null,
    slug: `event-${id}`,
    title: `Event ${id}`,
    kind: "irl",
    startsAt: new Date("2027-01-10T23:00:00Z"),
    endsAt: null,
    timezone: "America/New_York",
    orgName: "Club",
    cancelled: false,
    published: false,
    capacity: null,
    confirmedCount: 0,
    waitlistedCount: 0,
    ...overrides,
  };
}

type Block = {
  type: string;
  block_id?: string;
  text?: { text: string };
  elements?: { type: string; text?: unknown; url?: string }[];
};

function blocks(events: EventSummary[] | null): Block[] {
  return homeView(events, ROOT, NOW).blocks as Block[];
}

function sectionTexts(events: EventSummary[] | null): string[] {
  return blocks(events)
    .filter((b) => b.type === "section" && b.text)
    .map((b) => b.text!.text);
}

function dashboardUrls(events: EventSummary[]): string[] {
  return blocks(events)
    .flatMap((b) => b.elements ?? [])
    .map((e) => e.url)
    .filter((url): url is string => !!url?.includes("/dashboard/events/"));
}

describe("homeView", () => {
  it("signed-out view links to login with returnTo=/dashboard", () => {
    const view = homeView(null, ROOT, NOW);
    expect(view.type).toBe("home");
    expect(JSON.stringify(view)).toContain(
      "https://hackclub.rsvp/login?returnTo=/dashboard",
    );
  });

  it("lists a draft with org, counts and a dashboard link", () => {
    const draft = event({
      slug: "hack-night",
      title: "Hack Night",
      capacity: 50,
      confirmedCount: 3,
      waitlistedCount: 2,
    });
    const [text] = sectionTexts([draft]).filter((t) =>
      t.includes("Hack Night"),
    );
    expect(text).toContain("*Hack Night*");
    expect(text).toContain("Draft");
    expect(text).toContain("Club");
    expect(text).toContain("3/50 going · 2 waitlisted");
    expect(dashboardUrls([draft])).toEqual([
      "https://hackclub.rsvp/dashboard/events/hack-night",
    ]);
  });

  it("shows a live event without a capacity as plain going", () => {
    const live = event({ published: true, confirmedCount: 7 });
    const [text] = sectionTexts([live]).filter((t) => t.includes(live.title));
    expect(text).toContain("Live");
    expect(text).toContain("7 going");
    expect(text).not.toContain("waitlisted");
  });

  it("escapes the title", () => {
    const text = sectionTexts([event({ title: "<!channel> & *x*" })]).join(
      "\n",
    );
    expect(text).toContain("&lt;!channel&gt; &amp;");
    expect(text).not.toContain("<!channel>");
  });

  it("leaves out sub-RSVPs", () => {
    const sub = event({ parentId: 1, title: "Kickoff" });
    expect(JSON.stringify(blocks([sub]))).not.toContain("Kickoff");
  });

  it("folds past and cancelled events into one line", () => {
    const cancelled = event({ title: "Gone", cancelled: true });
    const ended = event({
      title: "Over",
      published: true,
      startsAt: new Date("2026-12-01T23:00:00Z"),
    });
    const json = JSON.stringify(blocks([cancelled, ended]));
    expect(json).not.toContain("Gone");
    expect(json).not.toContain("Over");
    expect(json).toContain("2 past events");
    expect(json).toContain("https://hackclub.rsvp/dashboard|see the dashboard");
  });

  it("keeps a draft whose date has passed in the list", () => {
    const stale = event({
      title: "Old draft",
      startsAt: new Date("2026-12-01T23:00:00Z"),
    });
    expect(sectionTexts([stale]).join("\n")).toContain("Old draft");
  });

  it("caps the list and stays under 100 blocks", () => {
    const many = Array.from({ length: 40 }, () => event());
    expect(dashboardUrls(many)).toHaveLength(HOME_EVENT_LIMIT);
    expect(HOME_EVENT_LIMIT).toBe(15);
    expect(JSON.stringify(blocks(many))).toContain("25 more");
    expect(blocks(many).length).toBeLessThanOrEqual(100);
  });

  it("draft gets a Publish button", () => {
    const draft = event();
    const actions = blocks([draft]).find(
      (b) => b.block_id === `event:${draft.id}`,
    ) as Block & { elements: Record<string, unknown>[] };
    expect(actions.elements).toContainEqual(
      expect.objectContaining({
        action_id: HOME_PUBLISH_ACTION,
        value: String(draft.id),
        style: "primary",
      }),
    );
  });

  it("live event gets no Publish button", () => {
    const json = JSON.stringify(blocks([event({ published: true })]));
    expect(json).not.toContain(HOME_PUBLISH_ACTION);
  });

  function rowActions(e: EventSummary): Record<string, unknown>[] {
    const row = blocks([e]).find((b) => b.block_id === `event:${e.id}`) as
      (Block & { elements: Record<string, unknown>[] }) | undefined;
    return row?.elements ?? [];
  }

  it("every event gets an Edit button carrying its id", () => {
    for (const e of [event(), event({ published: true })]) {
      expect(rowActions(e)).toContainEqual(
        expect.objectContaining({
          action_id: HOME_EDIT_ACTION,
          value: String(e.id),
        }),
      );
    }
  });

  it("orders a draft's buttons Publish, Edit, dashboard, Cancel", () => {
    expect(rowActions(event()).map((el) => el.action_id)).toEqual([
      HOME_PUBLISH_ACTION,
      HOME_EDIT_ACTION,
      "home_open_dashboard",
      HOME_CANCEL_ACTION,
    ]);
  });

  it("gives a live event a Message button carrying its id", () => {
    const live = event({ published: true });
    expect(rowActions(live)).toContainEqual(
      expect.objectContaining({
        action_id: HOME_MESSAGE_ACTION,
        value: String(live.id),
      }),
    );
    expect(rowActions(live).map((el) => el.action_id)).toEqual([
      HOME_EDIT_ACTION,
      HOME_MESSAGE_ACTION,
      "home_open_dashboard",
      HOME_CANCEL_ACTION,
    ]);
  });

  it("gives a draft no Message button", () => {
    expect(rowActions(event()).map((el) => el.action_id)).not.toContain(
      HOME_MESSAGE_ACTION,
    );
  });

  function cancelButton(e: EventSummary) {
    const actions = blocks([e]).find(
      (b) => b.block_id === `event:${e.id}`,
    ) as unknown as {
      elements: Record<string, unknown>[];
    };
    return actions.elements.find(
      (el) => el.action_id === HOME_CANCEL_ACTION,
    ) as
      | {
          value: string;
          style: string;
          confirm: { text: { text: string }; confirm: { text: string } };
        }
      | undefined;
  }

  it("cancel button carries a confirm dialog", () => {
    const live = event({
      published: true,
      confirmedCount: 2,
      waitlistedCount: 1,
    });
    const button = cancelButton(live);
    expect(button?.value).toBe(String(live.id));
    expect(button?.style).toBe("danger");
    expect(button?.confirm.confirm.text).toBe("Yes, cancel it");
    expect(button?.confirm.text.text).toBe(
      "3 people get a cancellation email. This can't be undone.",
    );
  });

  it("cancel confirm says when nobody has RSVPed", () => {
    expect(cancelButton(event())?.confirm.text.text).toBe(
      "Nobody has RSVPed yet. This can't be undone.",
    );
  });

  it("puts a New RSVP page button at the top", () => {
    const [, top] = blocks([event()]) as (Block & {
      elements: Record<string, unknown>[];
    })[];
    expect(top.type).toBe("actions");
    expect(top.elements).toEqual([
      expect.objectContaining({
        action_id: HOME_NEW_ACTION,
        style: "primary",
        text: expect.objectContaining({ text: "New RSVP page" }),
      }),
    ]);
  });

  it("empty list says so, with the New RSVP page button above", () => {
    const json = JSON.stringify(blocks([]));
    expect(json).toContain(HOME_NEW_ACTION);
    expect(json).toContain("You don't organize any events yet.");
    expect(json).not.toContain("/dashboard/events/new");
  });

  it("signed-out view has no New RSVP page button", () => {
    expect(JSON.stringify(blocks(null))).not.toContain(HOME_NEW_ACTION);
  });
});

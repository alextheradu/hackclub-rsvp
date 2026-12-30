import { describe, expect, it } from "vitest";
import type { EventSummary } from "@/lib/events";
import type { MyRsvp } from "@/lib/rsvps";
import {
  HOME_CANCEL_ACTION,
  HOME_EDIT_ACTION,
  HOME_EVENT_LIMIT,
  HOME_MESSAGE_ACTION,
  HOME_NEW_ACTION,
  HOME_ORGANIZERS_ACTION,
  HOME_PUBLISH_ACTION,
  homeView,
  type RecentRsvp,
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
    parentSlug: null,
    parentTitle: null,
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

  it("leaves out sub-RSVPs whose program is listed", () => {
    const program = event({ kind: "ysws", slug: "program" });
    const sub = event({
      parentId: program.id,
      title: "Kickoff",
      parentSlug: "program",
    });
    expect(JSON.stringify(blocks([program, sub]))).not.toContain("Kickoff");
  });

  it("shows a sub-RSVP you only co-organize, linked by program and sub", () => {
    const sub = event({
      parentId: 999,
      slug: "kickoff",
      title: "Kickoff",
      parentSlug: "program",
      parentTitle: "Program",
    });
    expect(sectionTexts([sub]).join("\n")).toContain("Kickoff");
    expect(dashboardUrls([sub])).toEqual([
      "https://hackclub.rsvp/dashboard/events/program.kickoff",
    ]);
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

  it("keeps a running YSWS with no end date in the list", () => {
    const running = event({
      title: "Running program",
      kind: "ysws",
      published: true,
      startsAt: new Date("2026-12-01T23:00:00Z"),
    });
    expect(sectionTexts([running]).join("\n")).toContain("Running program");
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

  it("orders a draft's buttons Publish, Edit, Organizers, dashboard, Cancel", () => {
    expect(rowActions(event()).map((el) => el.action_id)).toEqual([
      HOME_PUBLISH_ACTION,
      HOME_EDIT_ACTION,
      HOME_ORGANIZERS_ACTION,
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
      HOME_ORGANIZERS_ACTION,
      "home_open_dashboard",
      HOME_CANCEL_ACTION,
    ]);
  });

  it("gives drafts and live events an Organizers button carrying the id", () => {
    for (const e of [event(), event({ published: true })]) {
      expect(rowActions(e)).toContainEqual(
        expect.objectContaining({
          action_id: HOME_ORGANIZERS_ACTION,
          value: String(e.id),
        }),
      );
    }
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
      "Cancels it for 3 people. Anyone with Slack linked gets a DM. This can't be undone.",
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

describe("homeView recent RSVPs", () => {
  function recentLine(e: EventSummary, people: RecentRsvp[]) {
    const view = homeView([e], ROOT, NOW, new Map([[e.id, people]]));
    const contexts = (view.blocks as Block[]).filter(
      (b) => b.type === "context",
    ) as (Block & { elements: { text: string }[] })[];
    return contexts
      .map((b) => b.elements[0].text)
      .find((t) => t.startsWith("Recent:"));
  }

  it("shows recent people as Slack mentions", () => {
    expect(
      recentLine(event(), [
        { name: "maya", slackId: "U0MAYA" },
        { name: "sam", slackId: "W0SAM" },
      ]),
    ).toBe("Recent: <@U0MAYA>, <@W0SAM>");
  });

  it("escapes names without a Slack id and calls nameless people someone", () => {
    expect(
      recentLine(event(), [
        { name: "<b>&", slackId: null },
        { name: "Jo", slackId: "not an id" },
        { name: null, slackId: null },
      ]),
    ).toBe("Recent: &lt;b&gt;&amp;, Jo, someone");
  });

  it("puts the line between the event and its buttons", () => {
    const e = event();
    const view = homeView(
      [e],
      ROOT,
      NOW,
      new Map([[e.id, [{ name: "Jo", slackId: null }]]]),
    );
    const types = (view.blocks as Block[]).slice(2).map((b) => b.type);
    expect(types).toEqual(["section", "context", "actions", "divider"]);
  });

  it("adds no line for an event nobody has RSVPed to", () => {
    expect(recentLine(event(), [])).toBeUndefined();
    expect(JSON.stringify(blocks([event()]))).not.toContain("Recent:");
  });

  it("still fits in 100 blocks with 40 events that all have RSVPs", () => {
    const many = Array.from({ length: 40 }, () => event());
    const recent = new Map(
      many.map((e) => [e.id, [{ name: "Jo", slackId: "U0JO" }]]),
    );
    expect(homeView(many, ROOT, NOW, recent).blocks.length).toBeLessThanOrEqual(
      100,
    );
  });
});

describe("homeView going", () => {
  const going = (overrides: Partial<MyRsvp> = {}): MyRsvp => ({
    slug: "hack-night",
    title: "Hack Night",
    kind: "irl",
    parentId: null,
    startsAt: new Date("2027-01-10T23:00:00Z"),
    endsAt: null,
    timezone: "America/New_York",
    status: "confirmed",
    cancelled: false,
    parentSlug: null,
    ...overrides,
  });

  const view = (rsvps: MyRsvp[], events: EventSummary[] = []) =>
    homeView(events, ROOT, NOW, new Map(), rsvps).blocks as Block[];

  const texts = (rsvps: MyRsvp[]) =>
    view(rsvps)
      .filter((b) => b.type === "section" && b.text)
      .map((b) => b.text!.text);

  it("lists what the person is going to, linked, under its own heading", () => {
    const out = view([going()]);
    expect(out.map((b) => b.text?.text)).toContain("You're going to");
    expect(texts([going()])).toContainEqual(
      "*<https://hackclub.rsvp/hack-night|Hack Night>*\nGoing · Sun, Jan 10, 2027 · 6:00 PM EST",
    );
  });

  it("says Waitlist for someone waiting, and links a sub-RSVP under its program", () => {
    const [text] = texts([
      going({
        slug: "kickoff",
        kind: "ysws",
        parentId: 1,
        parentSlug: "remixed",
        status: "waitlisted",
      }),
    ]).slice(-1);
    expect(text).toContain("<https://hackclub.rsvp/remixed/kickoff|");
    expect(text).toContain("Waitlist · ");
  });

  it("has no heading when nothing is coming up", () => {
    const out = JSON.stringify(
      view([
        going({ startsAt: new Date("2026-12-01T00:00:00Z") }),
        going({ cancelled: true }),
      ]),
    );
    expect(out).not.toContain("You're going to");
    expect(out).not.toContain("Hack Night");
  });

  it("shows five and links to the rest", () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      going({ slug: `e${i}`, title: `Going ${i}` }),
    );
    const out = JSON.stringify(view(many));
    expect(out).toContain("Going 4");
    expect(out).not.toContain("Going 5");
    expect(out).toContain(
      "2 more, <https://hackclub.rsvp/dashboard/rsvps|see your RSVPs>",
    );
  });

  it("escapes the title", () => {
    expect(texts([going({ title: "<!channel> & co" })]).at(-1)).toContain(
      "|&lt;!channel&gt; &amp; co>",
    );
  });

  it("still fits in 100 blocks with a full list of events", () => {
    const events = Array.from({ length: 40 }, () => event());
    const many = Array.from({ length: 20 }, (_, i) => going({ slug: `e${i}` }));
    expect(view(many, events).length).toBeLessThanOrEqual(100);
  });
});

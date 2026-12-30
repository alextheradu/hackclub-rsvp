import { describe, expect, it } from "vitest";
import type { PublicEvent } from "@/lib/events";
import {
  CREATE_EVENT_CALLBACK_ID,
  createEventView,
  EDIT_EVENT_CALLBACK_ID,
  editEventView,
  editFormValues,
  MESSAGE_CALLBACK_ID,
  messageView,
  readFormValues,
} from "@/lib/slack-event-forms";
import { DEFAULT_THEME } from "@/lib/theme";

type Element = {
  type: string;
  initial_value?: string;
  initial_date_time?: number;
  initial_conversation?: string;
  initial_option?: { value: string };
  options?: { text: { text: string }; value: string }[];
  max_length?: number;
};
type InputBlock = {
  type: string;
  block_id: string;
  optional?: boolean;
  label: { text: string };
  element: Element;
};

const ORGS = [
  { id: 1, name: "Club", slug: "club" },
  { id: 2, name: "Night Owls", slug: "night-owls" },
];

function inputs(view: ReturnType<typeof createEventView>): InputBlock[] {
  return view.blocks as unknown as InputBlock[];
}

function block(view: ReturnType<typeof createEventView>, id: string) {
  return inputs(view).find((b) => b.block_id === id);
}

describe("createEventView", () => {
  const view = createEventView(ORGS, "America/New_York", "hackclub.rsvp");

  it("is a modal Slack sends back as the create form", () => {
    expect(view.type).toBe("modal");
    expect(view.callback_id).toBe(CREATE_EVENT_CALLBACK_ID);
    expect(CREATE_EVENT_CALLBACK_ID).toBe("home_create");
    expect(view.submit.text).toBe("Create");
  });

  it("names each block after the dashboard form field", () => {
    expect(inputs(view).map((b) => b.block_id)).toEqual([
      "kind",
      "title",
      "slug",
      "startsLocal",
      "timezone",
      "org",
      "orgName",
    ]);
    expect(inputs(view).every((b) => b.type === "input")).toBe(true);
  });

  it("offers the same two kinds as the dashboard", () => {
    const options = block(view, "kind")!.element.options!;
    expect(options.map((o) => [o.value, o.text.text])).toEqual([
      ["ysws", "YSWS program"],
      ["irl", "IRL event"],
    ]);
  });

  it("caps text fields like the dashboard", () => {
    expect(block(view, "title")!.element.max_length).toBe(120);
    expect(block(view, "slug")!.element.max_length).toBe(40);
    expect(block(view, "orgName")!.element.max_length).toBe(80);
  });

  it("lists the user's orgs plus New organization…, first one picked", () => {
    const org = block(view, "org")!.element;
    expect(org.options!.map((o) => [o.value, o.text.text])).toEqual([
      ["1", "Club"],
      ["2", "Night Owls"],
      ["new", "New organization…"],
    ]);
    expect(org.initial_option?.value).toBe("1");
    expect(block(view, "orgName")!.label.text).toBe("New organization name");
    expect(block(view, "orgName")!.optional).toBe(true);
  });

  it("asks only for an org name when the user has no orgs", () => {
    const first = createEventView([], "UTC", "hackclub.rsvp");
    expect(block(first, "org")).toBeUndefined();
    expect(block(first, "orgName")!.label.text).toBe("Organization name");
  });

  it("fits long org names into Slack's 75 character option text", () => {
    const long = createEventView(
      [{ id: 3, name: "x".repeat(100), slug: "x" }],
      "UTC",
      "hackclub.rsvp",
    );
    const [first] = block(long, "org")!.element.options!;
    expect(first.text.text.length).toBeLessThanOrEqual(75);
  });

  it("stays under Slack's 100 options with lots of orgs", () => {
    const many = Array.from({ length: 150 }, (_, i) => ({
      id: i + 1,
      name: `Org ${i}`,
      slug: `org-${i}`,
    }));
    const options = block(createEventView(many, "UTC", "hackclub.rsvp"), "org")!
      .element.options!;
    expect(options).toHaveLength(100);
    expect(options.at(-1)?.value).toBe("new");
  });

  it("uses a date picker for the start and prefills the timezone", () => {
    const starts = block(view, "startsLocal")!;
    expect(starts.element.type).toBe("datetimepicker");
    expect(starts.optional).toBe(true);
    expect(block(view, "timezone")!.element.initial_value).toBe(
      "America/New_York",
    );
  });

  it("leaves the URL name optional and says where it goes", () => {
    const slug = block(view, "slug")!;
    expect(slug.optional).toBe(true);
    expect(JSON.stringify(slug)).toContain("hackclub.rsvp/");
  });
});

describe("readFormValues", () => {
  it("reads text, radio and select values by field", () => {
    const state = {
      values: {
        title: { value: { type: "plain_text_input", value: "Hack Night" } },
        kind: {
          value: { type: "radio_buttons", selected_option: { value: "irl" } },
        },
        org: {
          value: { type: "static_select", selected_option: { value: "1" } },
        },
      },
    };
    expect(readFormValues(state)).toEqual({
      title: "Hack Night",
      kind: "irl",
      org: "1",
    });
  });

  it("turns the date picker into local time in the chosen timezone", () => {
    const state = {
      values: {
        startsLocal: {
          value: {
            type: "datetimepicker",
            selected_date_time: Date.UTC(2027, 0, 10, 23, 0) / 1000,
          },
        },
        timezone: {
          value: { type: "plain_text_input", value: " America/New_York " },
        },
      },
    };
    expect(readFormValues(state)).toEqual({
      startsLocal: "2027-01-10T18:00",
      timezone: " America/New_York ",
    });
  });

  it("reads the date picker in UTC when no timezone was given", () => {
    const state = {
      values: {
        startsLocal: {
          value: {
            type: "datetimepicker",
            selected_date_time: Date.UTC(2027, 0, 10, 23, 0) / 1000,
          },
        },
      },
    };
    expect(readFormValues(state)).toEqual({ startsLocal: "2027-01-10T23:00" });
  });

  it("turns empty fields and values that aren't strings into blanks", () => {
    const state = {
      values: {
        slug: { value: { type: "plain_text_input", value: null } },
        org: { value: { type: "static_select", selected_option: null } },
        title: { value: { type: "plain_text_input", value: 42 } },
        startsLocal: {
          value: { type: "datetimepicker", selected_date_time: "soon" },
        },
      },
    };
    expect(readFormValues(state)).toEqual({
      slug: "",
      org: "",
      title: "",
      startsLocal: "",
    });
  });

  it("reads the Slack channel picker", () => {
    const state = {
      values: {
        slackChannel: {
          value: {
            type: "conversations_select",
            selected_conversation: "C0NEWCHAN",
          },
        },
      },
    };
    expect(readFormValues(state)).toEqual({ slackChannel: "C0NEWCHAN" });
  });

  it("returns nothing for a state that isn't shaped like Slack's", () => {
    expect(readFormValues(undefined)).toEqual({});
    expect(readFormValues({ values: "x" })).toEqual({});
    expect(readFormValues({ values: { title: null } })).toEqual({});
  });
});

const COUNTERSPELL: PublicEvent = {
  id: 7,
  orgId: 1,
  parentId: null,
  slug: "counterspell",
  title: "Counterspell",
  kind: "irl",
  description: "Game jam",
  startsAt: new Date("2026-11-21T14:00:00Z"),
  endsAt: new Date("2026-11-22T22:00:00Z"),
  timezone: "America/New_York",
  locationDisplay: "Brooklyn, NY",
  onlineUrl: null,
  website: null,
  capacity: 120,
  cancelled: false,
  orgName: "Hack Club",
  slackChannelId: "C0EVENTS1",
  requiresVerification: false,
  feedbackEnabled: true,
  listed: true,
  rsvpsOpenAt: null,
  rsvpsCloseAt: null,
  theme: DEFAULT_THEME,
  questions: [],
  logoKey: null,
  fontKey: null,
  customHost: null,
  subsRequireParent: false,
  parentSlug: null,
  parentTitle: null,
  parentLogoKey: null,
  published: true,
};

describe("editEventView", () => {
  const view = editEventView(COUNTERSPELL);
  const edit = (id: string, v = view) =>
    (v.blocks as unknown as InputBlock[]).find((b) => b.block_id === id);
  const ids = (v: ReturnType<typeof editEventView>) =>
    (v.blocks as unknown as InputBlock[]).map((b) => b.block_id);

  it("is the edit form for that event", () => {
    expect(view.type).toBe("modal");
    expect(view.callback_id).toBe(EDIT_EVENT_CALLBACK_ID);
    expect(EDIT_EVENT_CALLBACK_ID).toBe("home_edit");
    expect(view.private_metadata).toBe("7");
    expect(view.submit.text).toBe("Save");
  });

  it("shows an IRL event's place and online link, not a website", () => {
    expect(ids(view)).toEqual([
      "title",
      "startsLocal",
      "endsLocal",
      "timezone",
      "capacity",
      "locationDisplay",
      "onlineUrl",
      "description",
      "slackChannel",
    ]);
  });

  it("shows a YSWS program's website instead", () => {
    expect(ids(editEventView({ ...COUNTERSPELL, kind: "ysws" }))).toEqual([
      "title",
      "startsLocal",
      "endsLocal",
      "timezone",
      "capacity",
      "website",
      "description",
      "slackChannel",
    ]);
  });

  it("fills in the event's current values", () => {
    expect(edit("title")!.element.initial_value).toBe("Counterspell");
    expect(edit("timezone")!.element.initial_value).toBe("America/New_York");
    expect(edit("capacity")!.element.initial_value).toBe("120");
    expect(edit("locationDisplay")!.element.initial_value).toBe("Brooklyn, NY");
    expect(edit("description")!.element.initial_value).toBe("Game jam");
    expect(edit("startsLocal")!.element.initial_date_time).toBe(
      Date.UTC(2026, 10, 21, 14, 0) / 1000,
    );
    expect(edit("endsLocal")!.element.initial_date_time).toBe(
      Date.UTC(2026, 10, 22, 22, 0) / 1000,
    );
    expect(edit("slackChannel")!.element.type).toBe("conversations_select");
    expect(edit("slackChannel")!.element.initial_conversation).toBe(
      "C0EVENTS1",
    );
  });

  it("leaves empty fields without a starting value", () => {
    const bare = editEventView({
      ...COUNTERSPELL,
      endsAt: null,
      capacity: null,
      onlineUrl: null,
      slackChannelId: null,
    });
    for (const id of ["endsLocal", "capacity", "onlineUrl", "slackChannel"]) {
      const element = edit(id, bare)!.element as Record<string, unknown>;
      expect(Object.keys(element)).not.toContain("initial_value");
      expect(Object.keys(element)).not.toContain("initial_date_time");
      expect(Object.keys(element)).not.toContain("initial_conversation");
    }
  });

  it("makes the start optional only for YSWS programs", () => {
    expect(edit("startsLocal")!.optional).toBeUndefined();
    expect(
      edit("startsLocal", editEventView({ ...COUNTERSPELL, kind: "ysws" }))!
        .optional,
    ).toBe(true);
  });

  it("leaves a description too long for Slack to the dashboard", () => {
    const long = editEventView({
      ...COUNTERSPELL,
      description: "x".repeat(3001),
    });
    expect(ids(long)).not.toContain("description");
    expect(edit("description")!.element.max_length).toBe(3000);
  });
});

describe("editFormValues", () => {
  const text = (value: string | null) => ({
    value: { type: "plain_text_input", value },
  });

  it("lays what was submitted over the event's current values", () => {
    const values = editFormValues(
      { ...COUNTERSPELL, requiresVerification: true },
      { values: { title: text("Counterspell 2"), capacity: text("200") } },
    );
    expect(values.title).toBe("Counterspell 2");
    expect(values.capacity).toBe("200");
    expect(values.locationDisplay).toBe("Brooklyn, NY");
  });

  it("keeps settings the Slack form doesn't show", () => {
    const values = editFormValues(
      {
        ...COUNTERSPELL,
        requiresVerification: true,
        description: "x".repeat(3500),
      },
      { values: { title: text("Counterspell") } },
    );
    expect(values.requiresVerification).toBe("on");
    expect(values.feedbackEnabled).toBe("on");
    expect(values.listed).toBe("on");
    expect(values.description).toHaveLength(3500);
  });

  it("lets a field emptied in the form come back empty", () => {
    const values = editFormValues(COUNTERSPELL, {
      values: { capacity: text(null), locationDisplay: text(null) },
    });
    expect(values.capacity).toBe("");
    expect(values.locationDisplay).toBe("");
  });
});

describe("messageView", () => {
  const view = messageView(COUNTERSPELL, 3);
  const json = JSON.stringify(view);

  it("is the message form for that event", () => {
    expect(view.type).toBe("modal");
    expect(view.callback_id).toBe(MESSAGE_CALLBACK_ID);
    expect(MESSAGE_CALLBACK_ID).toBe("home_message");
    expect(view.private_metadata).toBe("7");
    expect(view.submit.text).toBe("Send");
  });

  it("has one message box, capped like the dashboard", () => {
    const inputs = (view.blocks as unknown as InputBlock[]).filter(
      (b) => b.type === "input",
    );
    expect(inputs.map((b) => b.block_id)).toEqual(["message"]);
    const element = inputs[0].element as Element & { multiline?: boolean };
    expect(element.multiline).toBe(true);
    expect(element.max_length).toBe(2000);
  });

  it("says how many people it goes to", () => {
    expect(json).toContain(
      "Goes to 3 people by Slack DM, minus anyone who muted the event or has no Slack linked.",
    );
    expect(JSON.stringify(messageView(COUNTERSPELL, 1))).toContain(
      "Goes to 1 person by Slack DM",
    );
  });

  it("names the event as plain text", () => {
    const named = JSON.stringify(
      messageView({ ...COUNTERSPELL, title: "<!channel> party" }, 3),
    );
    expect(named).toContain('"type":"plain_text","text":"<!channel> party"');
  });
});

describe("date pickers", () => {
  const hint = (view: { blocks: unknown[] }, id: string) =>
    JSON.stringify(
      (view.blocks as { block_id?: string; hint?: unknown }[]).find(
        (b) => b.block_id === id,
      )?.hint,
    );

  // Slack shows a picked time in the organizer's own Slack timezone, which
  // can differ from the event's.
  it("says the times are in your Slack timezone", () => {
    const create = createEventView([], "UTC", "hackclub.rsvp");
    expect(hint(create, "startsLocal")).toContain("your Slack timezone");
    const edit = editEventView(COUNTERSPELL);
    expect(hint(edit, "startsLocal")).toContain("your Slack timezone");
    expect(hint(edit, "endsLocal")).toContain("your Slack timezone");
  });
});

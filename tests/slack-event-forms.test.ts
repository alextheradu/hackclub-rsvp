import { describe, expect, it } from "vitest";
import {
  CREATE_EVENT_CALLBACK_ID,
  createEventView,
  readFormValues,
} from "@/lib/slack-event-forms";

type Element = {
  type: string;
  initial_value?: string;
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

  it("leaves out empty fields and values that aren't strings", () => {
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
    expect(readFormValues(state)).toEqual({});
  });

  it("returns nothing for a state that isn't shaped like Slack's", () => {
    expect(readFormValues(undefined)).toEqual({});
    expect(readFormValues({ values: "x" })).toEqual({});
    expect(readFormValues({ values: { title: null } })).toEqual({});
  });
});

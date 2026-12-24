import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as events } from "@/app/api/slack/events/route";
import { POST as interactivity } from "@/app/api/slack/interactivity/route";

const {
  rsvpClicks,
  rsvpResult,
  homes,
  homeActions,
  createForms,
  createResult,
  editForms,
  editResult,
  messageForms,
  organizerLists,
  messageResult,
  organizerResult,
} = vi.hoisted(() => ({
  rsvpClicks: [] as unknown[][],
  rsvpResult: {
    value: { errors: {} } as
      { errors: Record<string, string> } | { view: unknown },
  },
  homes: [] as string[],
  homeActions: [] as unknown[][],
  createForms: [] as unknown[][],
  createResult: { errors: null as Record<string, string> | null },
  editForms: [] as unknown[][],
  editResult: {
    value: { ok: true, saved: "Saved." } as
      | { ok: true; saved: string }
      | { ok: false; errors: Record<string, string> },
  },
  messageForms: [] as unknown[][],
  organizerLists: [] as unknown[][],
  organizerResult: {
    value: { ok: true, done: "Added Cy." } as
      | { ok: true; done: string }
      | { ok: false; errors: Record<string, string> },
  },
  messageResult: {
    value: { ok: true, done: "Sending to 2 people." } as
      | { ok: true; done: string }
      | { ok: false; errors: Record<string, string> },
  },
}));

// after() needs a Next request scope that tests don't have; run it inline.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    void task();
  },
}));

vi.mock("@/lib/slack-home", async (original) => ({
  ...(await original<typeof import("@/lib/slack-home")>()),
  publishHome: async (slackUserId: string) => {
    homes.push(slackUserId);
  },
  handleHomeAction: async (...args: unknown[]) => {
    homeActions.push(args);
  },
}));

vi.mock("@/lib/slack-links", async (original) => ({
  ...(await original<typeof import("@/lib/slack-links")>()),
  rsvpFromSlack: async (...args: unknown[]) => {
    rsvpClicks.push(args);
    return null;
  },
  submitRsvpView: async () => rsvpResult.value,
}));

vi.mock("@/lib/slack-event-forms", async (original) => ({
  ...(await original<typeof import("@/lib/slack-event-forms")>()),
  openCreateEventModal: async (...args: unknown[]) => {
    createForms.push(args);
  },
  submitCreateEventView: async () => createResult.errors,
  openEditEventModal: async (...args: unknown[]) => {
    editForms.push(args);
  },
  submitEditEventView: async () => editResult.value,
  openMessageModal: async (...args: unknown[]) => {
    messageForms.push(args);
  },
  submitMessageView: async () => messageResult.value,
  openOrganizersModal: async (...args: unknown[]) => {
    organizerLists.push(args);
  },
  submitOrganizersView: async () => organizerResult.value,
}));

const SECRET = "test-signing-secret";
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.SLACK_SIGNING_SECRET;
  process.env.SLACK_SIGNING_SECRET = SECRET;
  rsvpClicks.length = 0;
  homes.length = 0;
  homeActions.length = 0;
  createForms.length = 0;
  createResult.errors = null;
  editForms.length = 0;
  messageForms.length = 0;
  organizerLists.length = 0;
  organizerResult.value = { ok: true, done: "Added Cy." };
  messageResult.value = { ok: true, done: "Sending to 2 people." };
  editResult.value = { ok: true, saved: "Saved." };
});

afterEach(() => {
  if (saved === undefined) delete process.env.SLACK_SIGNING_SECRET;
  else process.env.SLACK_SIGNING_SECRET = saved;
});

function now(): string {
  return String(Math.floor(Date.now() / 1000));
}

function request(
  path: string,
  body: string,
  opts: { timestamp?: string; secret?: string; signed?: boolean } = {},
): Request {
  const timestamp = opts.timestamp ?? now();
  const headers = new Headers({ "x-slack-request-timestamp": timestamp });
  if (opts.signed !== false) {
    const digest = createHmac("sha256", opts.secret ?? SECRET)
      .update(`v0:${timestamp}:${body}`)
      .digest("hex");
    headers.set("x-slack-signature", `v0=${digest}`);
  }
  return new Request(`https://hackclub.rsvp${path}`, {
    method: "POST",
    headers,
    body,
  });
}

const CHALLENGE = JSON.stringify({
  type: "url_verification",
  token: "ignored",
  challenge: "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P",
});

describe("POST /api/slack/events", () => {
  it("answers the url_verification challenge", async () => {
    const res = await events(request("/api/slack/events", CHALLENGE));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P",
    );
  });

  it("returns 401 for an unsigned request", async () => {
    const res = await events(
      request("/api/slack/events", CHALLENGE, { signed: false }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 for a bad signature", async () => {
    const res = await events(
      request("/api/slack/events", CHALLENGE, { secret: "wrong" }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 for a replayed request older than 5 minutes", async () => {
    const old = String(Math.floor(Date.now() / 1000) - 360);
    const res = await events(
      request("/api/slack/events", CHALLENGE, { timestamp: old }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 when no signing secret is configured", async () => {
    delete process.env.SLACK_SIGNING_SECRET;
    const res = await events(request("/api/slack/events", CHALLENGE));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a signed body that isn't JSON", async () => {
    const res = await events(request("/api/slack/events", "not json"));
    expect(res.status).toBe(400);
  });

  it("acknowledges events it doesn't handle", async () => {
    const body = JSON.stringify({
      type: "event_callback",
      event: { type: "app_mention" },
    });
    const res = await events(request("/api/slack/events", body));
    expect(res.status).toBe(200);
  });

  it("publishes Home when someone opens the Home tab", async () => {
    const body = JSON.stringify({
      type: "event_callback",
      event: { type: "app_home_opened", user: "U0ADA", tab: "home" },
    });
    const res = await events(request("/api/slack/events", body));
    expect(res.status).toBe(200);
    expect(homes).toEqual(["U0ADA"]);
  });

  it("ignores app_home_opened on the messages tab", async () => {
    const body = JSON.stringify({
      type: "event_callback",
      event: { type: "app_home_opened", user: "U0ADA", tab: "messages" },
    });
    const res = await events(request("/api/slack/events", body));
    expect(res.status).toBe(200);
    expect(homes).toEqual([]);
  });
});

describe("POST /api/slack/interactivity", () => {
  function form(payload: unknown): string {
    return new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  }

  it("returns 401 for an unsigned request", async () => {
    const body = form({ type: "block_actions", actions: [] });
    const res = await interactivity(
      request("/api/slack/interactivity", body, { signed: false }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 for a replayed request", async () => {
    const body = form({ type: "block_actions", actions: [] });
    const old = String(Math.floor(Date.now() / 1000) - 360);
    const res = await interactivity(
      request("/api/slack/interactivity", body, { timestamp: old }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 400 when the payload is missing or not JSON", async () => {
    expect(
      (await interactivity(request("/api/slack/interactivity", "a=b"))).status,
    ).toBe(400);
    expect(
      (
        await interactivity(
          request("/api/slack/interactivity", "payload=%7Bnope"),
        )
      ).status,
    ).toBe(400);
  });

  it("acknowledges actions it doesn't handle", async () => {
    const body = form({
      type: "block_actions",
      user: { id: "U0ADA" },
      actions: [{ action_id: "something_else", value: "1" }],
    });
    const res = await interactivity(request("/api/slack/interactivity", body));
    expect(res.status).toBe(200);
    expect(homeActions).toEqual([]);
  });

  it("opens the create form on a New RSVP page click", async () => {
    const body = form({
      type: "block_actions",
      user: { id: "U0ADA" },
      trigger_id: "T0TRIGGER",
      actions: [{ action_id: "home_new" }],
    });
    const res = await interactivity(request("/api/slack/interactivity", body));
    expect(res.status).toBe(200);
    expect(createForms).toEqual([["U0ADA", "T0TRIGGER"]]);
    expect(homeActions).toEqual([]);
  });

  function createSubmit() {
    return form({
      type: "view_submission",
      user: { id: "U0ADA" },
      view: { callback_id: "home_create", state: { values: {} } },
    });
  }

  it("sends create form errors back for Slack to show", async () => {
    createResult.errors = { slug: "That URL name is already taken." };
    const res = await interactivity(
      request("/api/slack/interactivity", createSubmit()),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      response_action: "errors",
      errors: { slug: "That URL name is already taken." },
    });
    expect(homes).toEqual([]);
  });

  it("closes the create form and redraws Home when it works", async () => {
    const res = await interactivity(
      request("/api/slack/interactivity", createSubmit()),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(homes).toEqual(["U0ADA"]);
  });

  it("opens the edit form on an Edit click", async () => {
    const body = form({
      type: "block_actions",
      user: { id: "U0ADA" },
      trigger_id: "T0TRIGGER",
      actions: [{ action_id: "home_edit", value: "5" }],
    });
    const res = await interactivity(request("/api/slack/interactivity", body));
    expect(res.status).toBe(200);
    expect(editForms).toEqual([["U0ADA", "5", "T0TRIGGER"]]);
  });

  function editSubmit() {
    return form({
      type: "view_submission",
      user: { id: "U0ADA" },
      view: { callback_id: "home_edit", private_metadata: "5", state: {} },
    });
  }

  it("sends edit form errors back for Slack to show", async () => {
    editResult.value = { ok: false, errors: { capacity: "Too small." } };
    const res = await interactivity(
      request("/api/slack/interactivity", editSubmit()),
    );
    expect(await res.json()).toEqual({
      response_action: "errors",
      errors: { capacity: "Too small." },
    });
    expect(homes).toEqual([]);
  });

  it("closes the edit form on a plain save and redraws Home", async () => {
    const res = await interactivity(
      request("/api/slack/interactivity", editSubmit()),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(homes).toEqual(["U0ADA"]);
  });

  it("shows a longer save note in the form", async () => {
    const note = "Saved. 1 person moved off the waitlist and got an email.";
    editResult.value = { ok: true, saved: note };
    const res = await interactivity(
      request("/api/slack/interactivity", editSubmit()),
    );
    const json = await res.json();
    expect(json.response_action).toBe("update");
    expect(json.view.type).toBe("modal");
    expect(JSON.stringify(json.view)).toContain(note);
    expect(homes).toEqual(["U0ADA"]);
  });

  it("opens the message form on a Message click", async () => {
    const body = form({
      type: "block_actions",
      user: { id: "U0ADA" },
      trigger_id: "T0TRIGGER",
      actions: [{ action_id: "home_message", value: "5" }],
    });
    const res = await interactivity(request("/api/slack/interactivity", body));
    expect(res.status).toBe(200);
    expect(messageForms).toEqual([["U0ADA", "5", "T0TRIGGER"]]);
  });

  it("opens the organizer list on an Organizers click", async () => {
    const body = form({
      type: "block_actions",
      user: { id: "U0ADA" },
      trigger_id: "T0TRIGGER",
      actions: [{ action_id: "home_organizers", value: "5" }],
    });
    const res = await interactivity(request("/api/slack/interactivity", body));
    expect(res.status).toBe(200);
    expect(organizerLists).toEqual([["U0ADA", "5", "T0TRIGGER"]]);
  });

  it("answers the organizer form with who was added, or the error", async () => {
    const submit = async () => {
      const res = await interactivity(
        request(
          "/api/slack/interactivity",
          form({
            type: "view_submission",
            user: { id: "U0ADA" },
            view: { callback_id: "home_organizers", private_metadata: "5" },
          }),
        ),
      );
      return res.json();
    };
    const done = await submit();
    expect(done.response_action).toBe("update");
    expect(JSON.stringify(done.view)).toContain("Added Cy.");

    const errors = { person: "Pick someone first." };
    organizerResult.value = { ok: false, errors };
    expect(await submit()).toEqual({ response_action: "errors", errors });
  });

  function messageSubmit() {
    return form({
      type: "view_submission",
      user: { id: "U0ADA" },
      view: { callback_id: "home_message", private_metadata: "5", state: {} },
    });
  }

  it("sends message form errors back for Slack to show", async () => {
    messageResult.value = {
      ok: false,
      errors: { message: "Write a message first." },
    };
    const res = await interactivity(
      request("/api/slack/interactivity", messageSubmit()),
    );
    expect(await res.json()).toEqual({
      response_action: "errors",
      errors: { message: "Write a message first." },
    });
  });

  it("replaces the message form with who it's going to", async () => {
    const res = await interactivity(
      request("/api/slack/interactivity", messageSubmit()),
    );
    const json = await res.json();
    expect(json.response_action).toBe("update");
    expect(JSON.stringify(json.view)).toContain("Sending to 2 people.");
    expect(homes).toEqual([]);
  });

  it.each(["home_publish", "home_cancel"])(
    "sends a %s click to the Home handler",
    async (actionId) => {
      const body = form({
        type: "block_actions",
        user: { id: "U0ADA" },
        trigger_id: "T0TRIGGER",
        actions: [{ action_id: actionId, value: "5" }],
      });
      const res = await interactivity(
        request("/api/slack/interactivity", body),
      );
      expect(res.status).toBe(200);
      expect(homeActions).toEqual([["U0ADA", actionId, "5", "T0TRIGGER"]]);
    },
  );
});

describe("the RSVP button and its question form", () => {
  const send = (payload: unknown) =>
    interactivity(
      request(
        "/api/slack/interactivity",
        new URLSearchParams({ payload: JSON.stringify(payload) }).toString(),
      ),
    );

  it("passes the click's trigger_id on, so the form can open", async () => {
    await send({
      type: "block_actions",
      user: { id: "U0ADA" },
      trigger_id: "t1",
      actions: [{ action_id: "rsvp", value: "7" }],
    });
    expect(rsvpClicks).toEqual([["U0ADA", "7", "t1"]]);
  });

  it("answers a submitted form with its errors or the result", async () => {
    const submitted = {
      type: "view_submission",
      user: { id: "U0ADA" },
      view: { callback_id: "rsvp_answers", private_metadata: "7" },
    };
    rsvpResult.value = { errors: { gh: "This question is required." } };
    expect(await (await send(submitted)).json()).toEqual({
      response_action: "errors",
      errors: { gh: "This question is required." },
    });
    rsvpResult.value = { view: { type: "modal" } };
    expect(await (await send(submitted)).json()).toEqual({
      response_action: "update",
      view: { type: "modal" },
    });
  });
});

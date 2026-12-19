import { toLocalDateTime } from "@/lib/datetime";
import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { createEventFromValues } from "@/lib/event-create";
import { listOrgsForUser, type OrgSummary } from "@/lib/events";
import { fetchSlackProfile, slackApi, type SlackProfile } from "@/lib/slack";
import { findSlackUser, notice } from "@/lib/slack-home";

export const CREATE_EVENT_CALLBACK_ID = "home_create";

export type SlackFormDeps = {
  slackApi: (method: string, body: Record<string, unknown>) => Promise<unknown>;
  fetchProfile: (slackId: string) => Promise<SlackProfile>;
};

const REAL: SlackFormDeps = { slackApi, fetchProfile: fetchSlackProfile };

export async function openCreateEventModal(
  slackUserId: string,
  triggerId: string,
  deps: SlackFormDeps = REAL,
  root: string = rootDomain(),
): Promise<void> {
  const userId = await findSlackUser(slackUserId);
  if (userId === null) {
    await deps.slackApi("views.open", {
      trigger_id: triggerId,
      view: notice(signInFirst(root)),
    });
    return;
  }
  const [orgs, profile] = await Promise.all([
    listOrgsForUser(userId),
    deps.fetchProfile(slackUserId),
  ]);
  await deps.slackApi("views.open", {
    trigger_id: triggerId,
    view: createEventView(orgs, profile.timeZone ?? "UTC", root),
  });
}

function signInFirst(root: string): string {
  return `Sign in at ${root} once before you create RSVP pages from Slack.`;
}

// Slack can only show an error under a block the form has.
const CREATE_FIELDS = new Set([
  "kind",
  "title",
  "slug",
  "startsLocal",
  "timezone",
  "org",
  "orgName",
]);

// Errors come back keyed by block for Slack to show in the form; null means
// the event exists and the form can close.
export async function submitCreateEventView(
  slackUserId: string,
  view: { state?: unknown },
  root: string = rootDomain(),
): Promise<Record<string, string> | null> {
  const userId = await findSlackUser(slackUserId);
  const user =
    userId === null
      ? null
      : await q().maybe<{ name: string | null; email: string }>(sql`
          SELECT COALESCE(slack_name, name) AS name, email FROM users
          WHERE id = ${userId}`);
  if (userId === null || !user) return { title: signInFirst(root) };

  const result = await createEventFromValues(
    { id: userId, ...user },
    readFormValues(view.state),
  );
  if (!result.ok) {
    const field =
      result.field && CREATE_FIELDS.has(result.field) ? result.field : "title";
    return { [field]: result.error };
  }
  return null;
}

const OPTION_MAX = 75;

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

function option(value: string, text: string, description?: string) {
  const fitted =
    text.length > OPTION_MAX ? `${text.slice(0, OPTION_MAX - 1)}…` : text;
  return {
    text: plain(fitted),
    value,
    ...(description ? { description: plain(description) } : {}),
  };
}

// block_id is the dashboard form's field name and every element's action_id
// is "value", so a submitted form reads as state.values[field].value.
function input(
  field: string,
  label: string,
  element: Record<string, unknown>,
  extra: { optional?: boolean; hint?: string } = {},
) {
  return {
    type: "input",
    block_id: field,
    label: plain(label),
    element: { action_id: "value", ...element },
    ...(extra.optional ? { optional: true } : {}),
    ...(extra.hint ? { hint: plain(extra.hint) } : {}),
  };
}

export function createEventView(
  orgs: OrgSummary[],
  timezone: string,
  root: string,
) {
  // shortcut: Slack allows 100 options, so past 99 orgs the rest can't be
  // picked here; switch to an external_select if anyone ever gets close.
  const orgOptions = [
    ...orgs.slice(0, 99).map((org) => option(String(org.id), org.name)),
    option("new", "New organization…"),
  ];
  const blocks = [
    input("kind", "Kind", {
      type: "radio_buttons",
      options: [
        option("ysws", "YSWS program", "Online, with a program website"),
        option("irl", "IRL event", "In person, with a place"),
      ],
    }),
    input("title", "Title", { type: "plain_text_input", max_length: 120 }),
    input(
      "slug",
      "URL name",
      { type: "plain_text_input", max_length: 40 },
      {
        optional: true,
        hint: `Lowercase letters, numbers and hyphens. Leave it empty to make one from the title: ${root}/your-name.`,
      },
    ),
    input(
      "startsLocal",
      "Starts",
      { type: "datetimepicker" },
      { optional: true, hint: "Needed for IRL events." },
    ),
    input(
      "timezone",
      "Timezone",
      { type: "plain_text_input", initial_value: timezone },
      { hint: "From your Slack profile, like America/New_York." },
    ),
    ...(orgs.length > 0
      ? [
          input("org", "Organization", {
            type: "static_select",
            options: orgOptions,
            initial_option: orgOptions[0],
          }),
        ]
      : []),
    input(
      "orgName",
      orgs.length > 0 ? "New organization name" : "Organization name",
      {
        type: "plain_text_input",
        max_length: 80,
        placeholder: plain("Defaults to your name"),
      },
      {
        optional: true,
        ...(orgs.length > 0
          ? { hint: "Only used if you picked New organization…" }
          : {}),
      },
    ),
  ];
  return {
    type: "modal",
    callback_id: CREATE_EVENT_CALLBACK_ID,
    title: plain("New RSVP page"),
    submit: plain("Create"),
    close: plain("Cancel"),
    blocks,
  };
}

type ElementState = {
  value?: unknown;
  selected_option?: { value?: unknown } | null;
  selected_date_time?: unknown;
};

// Turns a submitted form back into the dashboard's form values. Slack sends
// a picked date and time as Unix seconds, so it becomes local time in the
// timezone typed into the same form.
export function readFormValues(state: unknown): Record<string, string> {
  const blocks = (state as { values?: unknown } | undefined)?.values;
  if (!blocks || typeof blocks !== "object") return {};

  const values: Record<string, string> = {};
  const times: [string, number][] = [];
  for (const [field, block] of Object.entries(blocks)) {
    const element = (block as { value?: ElementState } | null)?.value;
    if (!element) continue;
    const text = element.value ?? element.selected_option?.value;
    if (typeof text === "string") values[field] = text;
    if (typeof element.selected_date_time === "number")
      times.push([field, element.selected_date_time]);
  }
  const timeZone = values.timezone?.trim() || "UTC";
  for (const [field, seconds] of times) {
    values[field] = toLocalDateTime(new Date(seconds * 1000), timeZone);
  }
  return values;
}

import { toLocalDateTime } from "@/lib/datetime";
import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { broadcastToAttendees } from "@/lib/event-broadcast";
import { createEventFromValues } from "@/lib/event-create";
import { eventFormValues } from "@/lib/event-form";
import {
  addOrganizerById,
  addOrganizerMessage,
  listOrganizers,
} from "@/lib/event-organizers";
import { updateEventFromValues } from "@/lib/event-update";
import {
  BROADCAST_MAX_LENGTH,
  canManageEvent,
  getEventById,
  listOrgsForUser,
  type OrgSummary,
  type PublicEvent,
} from "@/lib/events";
import {
  escapeSlack,
  fetchSlackProfile,
  slackApi,
  type SlackProfile,
} from "@/lib/slack";
import { findSlackUser, notice, person } from "@/lib/slack-home";
import { parseEventId } from "@/lib/slack-links";
import { eventKey } from "@/lib/slug";

export const CREATE_EVENT_CALLBACK_ID = "home_create";
export const EDIT_EVENT_CALLBACK_ID = "home_edit";
export const MESSAGE_CALLBACK_ID = "home_message";
export const ORGANIZERS_CALLBACK_ID = "home_organizers";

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
  return `Sign in at ${root} once to manage your RSVP pages from Slack.`;
}

// value is a button's, so untrusted: the event is looked up and membership
// checked before any form for it opens.
async function managedEvent(
  slackUserId: string,
  value: unknown,
): Promise<PublicEvent | "sign_in" | "not_yours"> {
  const userId = await findSlackUser(slackUserId);
  if (userId === null) return "sign_in";
  const eventId = parseEventId(value);
  const event = eventId === null ? null : await getEventById(eventId);
  if (!event || !(await canManageEvent(userId, event.id))) return "not_yours";
  return event;
}

// Same messages as the dashboard.
export async function openEditEventModal(
  slackUserId: string,
  value: unknown,
  triggerId: string,
  deps: SlackFormDeps = REAL,
  root: string = rootDomain(),
): Promise<void> {
  const event = await managedEvent(slackUserId, value);
  let view: unknown;
  if (event === "sign_in") view = notice(signInFirst(root));
  else if (event === "not_yours")
    view = notice("You can't edit an event you don't organize.");
  else if (event.cancelled) view = notice("Cancelled events can't be edited.");
  else view = editEventView(event);
  await deps.slackApi("views.open", { trigger_id: triggerId, view });
}

// Everyone confirmed or waitlisted gets the message, as queueBroadcast sends.
export async function openMessageModal(
  slackUserId: string,
  value: unknown,
  triggerId: string,
  deps: SlackFormDeps = REAL,
  root: string = rootDomain(),
): Promise<void> {
  const event = await managedEvent(slackUserId, value);
  let view: unknown;
  if (event === "sign_in") view = notice(signInFirst(root));
  else if (event === "not_yours")
    view = notice(
      "You can't message attendees of an event you don't organize.",
    );
  else if (event.cancelled) view = notice("This event is cancelled.");
  else {
    const { recipients } = await q().one<{ recipients: number }>(sql`
      SELECT count(*)::int AS recipients FROM rsvps
      WHERE event_id = ${event.id} AND status IN ('confirmed', 'waitlisted')`);
    view = messageView(event, recipients);
  }
  await deps.slackApi("views.open", { trigger_id: triggerId, view });
}

// Slack refuses a section over 3000 characters.
const SECTION_MAX = 3000;

function joinLines(lines: string[]): string {
  let text = "";
  for (const [i, line] of lines.entries()) {
    const next = text ? `${text}\n${line}` : line;
    // 20 leaves room for the "and N more" line.
    if (next.length > SECTION_MAX - 20)
      return `${text}\nand ${lines.length - i} more`;
    text = next;
  }
  return text;
}

export async function openOrganizersModal(
  slackUserId: string,
  value: unknown,
  triggerId: string,
  deps: SlackFormDeps = REAL,
  root: string = rootDomain(),
): Promise<void> {
  const userId = await findSlackUser(slackUserId);
  const eventId = parseEventId(value);
  const event = eventId === null ? null : await getEventById(eventId);
  // Null unless this person can manage the event.
  const list =
    userId === null || !event ? null : await listOrganizers(userId, event.id);
  let view: unknown;
  if (userId === null) view = notice(signInFirst(root));
  else if (!event || !list)
    view = notice("You can't see organizers of an event you don't organize.");
  else {
    const from = {
      org: ` · From ${escapeSlack(event.orgName)}`,
      program: ` · From ${escapeSlack(event.parentTitle ?? "")}`,
      event: "",
    };
    const text = joinLines([
      ...list.organizers.map(
        (o) =>
          person({ name: o.name ?? o.email, slackId: o.slackId }) +
          from[o.source],
      ),
      ...list.invites.map((i) => `${escapeSlack(i.email)} · Invited`),
    ]);
    const settings = `https://${root}/dashboard/events/${eventKey(event)}/settings`;
    view = {
      type: "modal",
      callback_id: ORGANIZERS_CALLBACK_ID,
      private_metadata: String(event.id),
      title: plain("Organizers"),
      submit: plain("Add"),
      close: plain("Close"),
      blocks: [
        {
          type: "section",
          text: { type: "mrkdwn", text: text || "Nobody yet.", verbatim: true },
        },
        input("person", "Add someone", { type: "users_select" }),
        {
          type: "context",
          elements: [
            {
              type: "mrkdwn",
              text: `<${settings}|Add by email or remove people in the dashboard>`,
            },
          ],
        },
      ],
    };
  }
  await deps.slackApi("views.open", { trigger_id: triggerId, view });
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
      {
        optional: true,
        hint: "Needed for IRL events. Times are in your Slack timezone.",
      },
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

// Slack's text inputs stop at 3000 characters, under the dashboard's 4000.
const SLACK_TEXT_MAX = 3000;

// Slack's date pickers show times in the organizer's own Slack timezone,
// which can differ from the event's.
const IN_YOUR_TIMEZONE = "Times are in your Slack timezone.";

// Slack rejects an empty initial value, so a blank field starts with none.
function prefilled(key: string, value: string | number | undefined) {
  return value === undefined || value === "" ? {} : { [key]: value };
}

// The same fields as the dashboard's settings form, filled in with the
// event's current values. The event id rides along in private_metadata.
export function editEventView(event: PublicEvent) {
  const values = eventFormValues(event);
  const text = (field: string, maxLength?: number) => ({
    type: "plain_text_input",
    ...(maxLength ? { max_length: maxLength } : {}),
    ...prefilled("initial_value", values[field]),
  });
  const time = (date: Date | null) => ({
    type: "datetimepicker",
    ...prefilled("initial_date_time", date ? date.getTime() / 1000 : undefined),
  });
  const description = values.description ?? "";

  const blocks = [
    input("title", "Title", text("title", 120)),
    input("startsLocal", "Starts", time(event.startsAt), {
      optional: event.kind === "ysws",
      hint: IN_YOUR_TIMEZONE,
    }),
    input("endsLocal", "Ends", time(event.endsAt), {
      optional: true,
      hint: IN_YOUR_TIMEZONE,
    }),
    input("timezone", "Timezone", text("timezone"), {
      hint: "Like America/New_York.",
    }),
    input(
      "capacity",
      "Capacity",
      {
        type: "number_input",
        is_decimal_allowed: false,
        min_value: "1",
        placeholder: plain("No limit"),
        ...prefilled("initial_value", values.capacity),
      },
      { optional: true, hint: "Raising it promotes the waitlist." },
    ),
    ...(event.kind === "ysws"
      ? [
          input(
            "website",
            "Program website",
            { ...text("website"), placeholder: plain("example.com") },
            { optional: true },
          ),
        ]
      : [
          input(
            "locationDisplay",
            "Where",
            {
              ...text("locationDisplay", 160),
              placeholder: plain("Brooklyn, NY"),
            },
            { optional: true },
          ),
          input(
            "onlineUrl",
            "Online link",
            { ...text("onlineUrl"), placeholder: plain("example.com/join") },
            { optional: true },
          ),
        ]),
    ...(description.length <= SLACK_TEXT_MAX
      ? [
          input(
            "description",
            "Description",
            { ...text("description", SLACK_TEXT_MAX), multiline: true },
            { optional: true },
          ),
        ]
      : []),
    input(
      "slackChannel",
      "Slack channel",
      {
        type: "conversations_select",
        filter: { include: ["public", "private"], exclude_bot_users: true },
        ...prefilled("initial_conversation", values.slackChannel),
      },
      {
        optional: true,
        hint: "If the channel is private, add the RSVP bot to it first.",
      },
    ),
  ];
  return {
    type: "modal",
    callback_id: EDIT_EVENT_CALLBACK_ID,
    private_metadata: String(event.id),
    title: plain("Edit event"),
    submit: plain("Save"),
    close: plain("Cancel"),
    blocks,
  };
}

// The dashboard's broadcast form. Slack has no confirm on a form's submit
// button, so the hint says up front how many people get the message.
export function messageView(event: PublicEvent, recipients: number) {
  const people = `${recipients} ${recipients === 1 ? "person" : "people"}`;
  return {
    type: "modal",
    callback_id: MESSAGE_CALLBACK_ID,
    private_metadata: String(event.id),
    title: plain("Message attendees"),
    submit: plain("Send"),
    close: plain("Cancel"),
    blocks: [
      { type: "context", elements: [plain(event.title)] },
      input(
        "message",
        "Message",
        {
          type: "plain_text_input",
          multiline: true,
          max_length: BROADCAST_MAX_LENGTH,
          placeholder: plain("Doors open at 6. Bring a laptop and a charger!"),
        },
        {
          hint: `Goes to ${people} by Slack DM, minus anyone who muted the event or has no Slack linked.`,
        },
      ),
    ],
  };
}

type ElementState = {
  value?: unknown;
  selected_option?: { value?: unknown } | null;
  selected_date_time?: unknown;
  selected_conversation?: unknown;
  selected_user?: unknown;
};

// Turns a submitted form back into the dashboard's form values. Every block
// the form has gives a string, blank when emptied, so a cleared field clears.
// Slack sends a picked date and time as Unix seconds, so it becomes local
// time in the timezone typed into the same form.
export function readFormValues(state: unknown): Record<string, string> {
  const blocks = (state as { values?: unknown } | undefined)?.values;
  if (!blocks || typeof blocks !== "object") return {};

  const values: Record<string, string> = {};
  const times: [string, number][] = [];
  for (const [field, block] of Object.entries(blocks)) {
    const element = (block as { value?: ElementState } | null)?.value;
    if (!element) continue;
    const text =
      element.value ??
      element.selected_option?.value ??
      element.selected_conversation ??
      element.selected_user;
    values[field] = typeof text === "string" ? text : "";
    if (typeof element.selected_date_time === "number")
      times.push([field, element.selected_date_time]);
  }
  const timeZone = values.timezone?.trim() || "UTC";
  for (const [field, seconds] of times) {
    values[field] = toLocalDateTime(new Date(seconds * 1000), timeZone);
  }
  return values;
}

// The edit form leaves out settings the dashboard has (verified only,
// feedback, a description too long for Slack), so those keep their values.
export function editFormValues(
  event: PublicEvent,
  state: unknown,
): Record<string, string> {
  return { ...eventFormValues(event), ...readFormValues(state) };
}

export type EditSubmitResult =
  { ok: true; saved: string } | { ok: false; errors: Record<string, string> };

// private_metadata is untrusted like a button value: the event is looked up
// again and updateEvent checks membership. An error goes under its field if
// the form the organizer saw has one, otherwise under the title.
export async function submitEditEventView(
  slackUserId: string,
  view: { private_metadata?: unknown; state?: unknown },
  root: string = rootDomain(),
): Promise<EditSubmitResult> {
  const fail = (field: string, error: string): EditSubmitResult => ({
    ok: false,
    errors: { [field]: error },
  });
  const userId = await findSlackUser(slackUserId);
  if (userId === null) return fail("title", signInFirst(root));

  const eventId = parseEventId(view.private_metadata);
  const event = eventId === null ? null : await getEventById(eventId);
  // What updateEventFromValues says about someone else's.
  if (!event) return fail("title", "Event not found.");

  const result = await updateEventFromValues(
    userId,
    event,
    editFormValues(event, view.state),
  );
  if (result.ok) return result;
  const shown = editEventView(event).blocks.map((block) => block.block_id);
  return fail(
    result.field && shown.includes(result.field) ? result.field : "title",
    result.error,
  );
}

export type MessageSubmitResult =
  { ok: true; done: string } | { ok: false; errors: Record<string, string> };

// The form has one box, so every error goes under it. queueBroadcast checks
// membership again for the event id in private_metadata.
export async function submitMessageView(
  slackUserId: string,
  view: { private_metadata?: unknown; state?: unknown },
  root: string = rootDomain(),
): Promise<MessageSubmitResult> {
  const fail = (error: string): MessageSubmitResult => ({
    ok: false,
    errors: { message: error },
  });
  const userId = await findSlackUser(slackUserId);
  if (userId === null) return fail(signInFirst(root));
  const eventId = parseEventId(view.private_metadata);
  if (eventId === null) return fail("Event not found.");

  const result = await broadcastToAttendees(
    userId,
    eventId,
    readFormValues(view.state).message ?? "",
  );
  return result.ok ? result : fail(result.error);
}

// The form has one picker, so every error goes under it. Whether the picked
// person has an account is only said to someone who can manage the event.
export async function submitOrganizersView(
  slackUserId: string,
  view: { private_metadata?: unknown; state?: unknown },
  root: string = rootDomain(),
): Promise<MessageSubmitResult> {
  const fail = (error: string): MessageSubmitResult => ({
    ok: false,
    errors: { person: error },
  });
  const userId = await findSlackUser(slackUserId);
  if (userId === null) return fail(signInFirst(root));
  const eventId = parseEventId(view.private_metadata);
  if (eventId === null || !(await canManageEvent(userId, eventId)))
    return fail("You can't edit an event you don't organize.");

  const picked = readFormValues(view.state).person;
  if (!picked) return fail("Pick someone first.");
  const targetId = await findSlackUser(picked);
  if (targetId === null) return fail(`Ask them to sign in at ${root} once.`);

  const result = await addOrganizerById(userId, eventId, targetId);
  const target = await q().maybe<{ name: string | null }>(sql`
    SELECT COALESCE(slack_name, name) AS name FROM users
    WHERE id = ${targetId}`);
  const { error, done } = addOrganizerMessage(result, target?.name ?? "them");
  return done ? { ok: true, done } : fail(error ?? "Something went wrong.");
}

import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import {
  cancelEvent,
  listEventsForUser,
  publishEvent,
  type EventSummary,
} from "@/lib/events";
import { groupEvents, topLevelEvents } from "@/lib/event-list";
import { formatEventWhen } from "@/lib/format";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { eventEnded } from "@/lib/rsvp-window";
import { listMyRsvps, type MyRsvp } from "@/lib/rsvps";
import { escapeSlack, slackApi } from "@/lib/slack";
import { parseEventId } from "@/lib/slack-links";
import { eventKey, eventUrl } from "@/lib/slug";

export const HOME_EVENT_LIMIT = 15;
export const HOME_GOING_LIMIT = 5;

export const HOME_PUBLISH_ACTION = "home_publish";
export const HOME_CANCEL_ACTION = "home_cancel";
export const HOME_NEW_ACTION = "home_new";
export const HOME_EDIT_ACTION = "home_edit";
export const HOME_MESSAGE_ACTION = "home_message";
export const HOME_ORGANIZERS_ACTION = "home_organizers";

export type HomeView = { type: "home"; blocks: unknown[] };

export type SlackHomeDeps = {
  slackApi: (method: string, body: Record<string, unknown>) => Promise<unknown>;
};

const REAL: SlackHomeDeps = { slackApi };

// slack_id isn't unique, so take the account signed in to most recently, as
// rsvpFromSlack does. A banned newest account doesn't fall back to an older
// one, or a ban could be dodged by keeping a second account around.
// Someone who only RSVPed from Slack (createSlackOnlyUser) doesn't count:
// organizing needs a real sign-in.
export async function findSlackUser(
  slackUserId: string,
): Promise<number | null> {
  const row = await q().maybe<{ id: string; banned: boolean }>(sql`
    SELECT id, banned_at IS NOT NULL AS banned FROM users
    WHERE slack_id = ${slackUserId} AND hca_id NOT LIKE 'slack:%'
    ORDER BY last_login_at DESC NULLS LAST, id DESC
    LIMIT 1`);
  return row && !row.banned ? Number(row.id) : null;
}

export type RecentRsvp = { name: string | null; slackId: string | null };

// The newest five people going or waitlisted for each event, newest first,
// in one query for the whole Home tab.
export async function recentRsvps(
  eventIds: number[],
): Promise<Map<number, RecentRsvp[]>> {
  const recent = new Map<number, RecentRsvp[]>();
  if (eventIds.length === 0) return recent;
  const rows = await q().many<{
    event_id: string;
    name: string | null;
    slack_id: string | null;
  }>(sql`
    SELECT r.event_id, COALESCE(u.slack_name, u.name) AS name, u.slack_id
    FROM (
      SELECT event_id, user_id, created_at, id,
             row_number() OVER (
               PARTITION BY event_id ORDER BY created_at DESC, id DESC
             ) AS n
      FROM rsvps
      WHERE event_id = ANY(${eventIds}::bigint[])
        AND status IN ('confirmed', 'waitlisted')
    ) r
    JOIN users u ON u.id = r.user_id
    WHERE r.n <= 5
    ORDER BY r.event_id, r.n`);
  for (const row of rows) {
    const id = Number(row.event_id);
    const list = recent.get(id) ?? [];
    list.push({ name: row.name, slackId: row.slack_id });
    recent.set(id, list);
  }
  return recent;
}

export async function publishHome(
  slackUserId: string,
  deps: SlackHomeDeps = REAL,
  root: string = rootDomain(),
  now: Date = new Date(),
): Promise<void> {
  const userId = await findSlackUser(slackUserId);
  const [events, going] =
    userId === null
      ? [null, []]
      : await Promise.all([listEventsForUser(userId), listMyRsvps(userId)]);
  const recent = await recentRsvps(
    topLevelEvents(events ?? []).map((e) => e.id),
  );
  await deps.slackApi("views.publish", {
    user_id: slackUserId,
    view: homeView(events, root, now, recent, going),
  });
}

async function publishFromHome(
  userId: number,
  eventId: number,
): Promise<string | null> {
  if (!(await hit(`publish-event:user:${userId}`, 10, 60)).allowed)
    return RATE_LIMIT_MESSAGE;
  const event = await q().maybe<{ cancelled: boolean }>(sql`
    SELECT cancelled_at IS NOT NULL AS cancelled FROM events
    WHERE id = ${eventId}`);
  if (event?.cancelled) return "Cancelled events can't be published.";
  const result = await publishEvent(userId, eventId);
  return result === "not_member"
    ? "You can't publish an event you don't organize."
    : null;
}

async function cancelFromHome(
  userId: number,
  eventId: number,
): Promise<string | null> {
  if (!(await hit(`cancel-event:user:${userId}`, 10, 60)).allowed)
    return RATE_LIMIT_MESSAGE;
  const result = await cancelEvent(userId, eventId);
  return result === "not_member"
    ? "You can't cancel an event you don't organize."
    : null;
}

export function notice(text: string) {
  return {
    type: "modal",
    title: plain("RSVP"),
    close: plain("Close"),
    blocks: [{ type: "section", text: plain(text) }],
  };
}

export async function handleHomeAction(
  slackUserId: string,
  actionId: string,
  value: unknown,
  triggerId: string | undefined,
  deps: SlackHomeDeps = REAL,
): Promise<void> {
  const userId = await findSlackUser(slackUserId);
  const eventId = parseEventId(value);
  let error: string | null = null;
  if (userId !== null && eventId !== null) {
    if (actionId === HOME_PUBLISH_ACTION)
      error = await publishFromHome(userId, eventId);
    if (actionId === HOME_CANCEL_ACTION)
      error = await cancelFromHome(userId, eventId);
  }
  if (error && triggerId) {
    await deps.slackApi("views.open", {
      trigger_id: triggerId,
      view: notice(error),
    });
  }
  await publishHome(slackUserId, deps);
}

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

function mrkdwn(text: string) {
  return { type: "mrkdwn", text };
}

function linkButton(text: string, url: string, actionId: string) {
  return { type: "button", text: plain(text), url, action_id: actionId };
}

function isPast(event: EventSummary, now: Date): boolean {
  return event.cancelled || (event.published && eventEnded(event, now));
}

function counts(event: EventSummary): string {
  const going =
    event.capacity === null
      ? `${event.confirmedCount} going`
      : `${event.confirmedCount}/${event.capacity} going`;
  return event.waitlistedCount > 0
    ? `${going} · ${event.waitlistedCount} waitlisted`
    : going;
}

// Someone with a real Slack id is a mention; anyone else is their escaped
// name, so a name can't ping a channel.
export function person(rsvp: RecentRsvp): string {
  if (rsvp.slackId && /^[UW][A-Z0-9]+$/.test(rsvp.slackId))
    return `<@${rsvp.slackId}>`;
  return rsvp.name ? escapeSlack(rsvp.name) : "someone";
}

function eventBlocks(
  event: EventSummary,
  root: string,
  recent: RecentRsvp[],
): unknown[] {
  const status = event.published ? "Live" : "Draft";
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  return [
    {
      type: "section",
      text: mrkdwn(
        [
          `*${escapeSlack(event.title)}*`,
          `${status} · ${escapeSlack(event.orgName)} · ${when}`,
          counts(event),
        ].join("\n"),
      ),
    },
    ...(recent.length > 0
      ? [
          {
            type: "context",
            elements: [mrkdwn(`Recent: ${recent.map(person).join(", ")}`)],
          },
        ]
      : []),
    {
      type: "actions",
      block_id: `event:${event.id}`,
      elements: [
        ...(event.published
          ? []
          : [
              {
                type: "button",
                text: plain("Publish"),
                action_id: HOME_PUBLISH_ACTION,
                value: String(event.id),
                style: "primary",
              },
            ]),
        {
          type: "button",
          text: plain("Edit"),
          action_id: HOME_EDIT_ACTION,
          value: String(event.id),
        },
        ...(event.published
          ? [
              {
                type: "button",
                text: plain("Message"),
                action_id: HOME_MESSAGE_ACTION,
                value: String(event.id),
              },
            ]
          : []),
        {
          type: "button",
          text: plain("Organizers"),
          action_id: HOME_ORGANIZERS_ACTION,
          value: String(event.id),
        },
        linkButton(
          "Open in dashboard",
          `https://${root}/dashboard/events/${eventKey(event)}`,
          "home_open_dashboard",
        ),
        cancelButton(event),
      ],
    },
    { type: "divider" },
  ];
}

function cancelButton(event: EventSummary) {
  const notify = event.confirmedCount + event.waitlistedCount;
  return {
    type: "button",
    text: plain("Cancel event"),
    action_id: HOME_CANCEL_ACTION,
    value: String(event.id),
    style: "danger",
    confirm: {
      title: plain("Cancel this event?"),
      text: plain(
        notify === 0
          ? "Nobody has RSVPed yet. This can't be undone."
          : `${notify} ${notify === 1 ? "person gets" : "people get"} a cancellation email. This can't be undone.`,
      ),
      confirm: plain("Yes, cancel it"),
      deny: plain("Keep it"),
      style: "danger",
    },
  };
}

// The person's own upcoming RSVPs, same rule as the Your RSVPs page.
function goingBlocks(rsvps: MyRsvp[], root: string, now: Date): unknown[] {
  const upcoming = groupEvents(rsvps, now).upcoming;
  if (upcoming.length === 0) return [];
  const more = upcoming.length - HOME_GOING_LIMIT;
  return [
    { type: "header", text: plain("You're going to") },
    ...upcoming.slice(0, HOME_GOING_LIMIT).map((rsvp) => ({
      type: "section",
      text: mrkdwn(
        [
          `*<${eventUrl(rsvp, root)}|${escapeSlack(rsvp.title)}>*`,
          `${rsvp.status === "confirmed" ? "Going" : "Waitlist"} · ${formatEventWhen(rsvp.startsAt, rsvp.endsAt, rsvp.timezone)}`,
        ].join("\n"),
      ),
    })),
    ...(more > 0
      ? [
          {
            type: "context",
            elements: [
              mrkdwn(
                `${more} more, <https://${root}/dashboard/rsvps|see your RSVPs>`,
              ),
            ],
          },
        ]
      : []),
  ];
}

export function homeView(
  events: EventSummary[] | null,
  root: string,
  now: Date,
  recent: Map<number, RecentRsvp[]> = new Map(),
  going: MyRsvp[] = [],
): HomeView {
  if (events === null) {
    return {
      type: "home",
      blocks: [
        {
          type: "section",
          text: mrkdwn(
            `Sign in at ${root} once to manage your RSVP pages from here.`,
          ),
          accessory: linkButton(
            "Sign in",
            `https://${root}/login?returnTo=/dashboard`,
            "home_sign_in",
          ),
        },
      ],
    };
  }

  const topLevel = topLevelEvents(events);
  const current = topLevel.filter((event) => !isPast(event, now));
  const shown = current.slice(0, HOME_EVENT_LIMIT);
  const past = topLevel.length - current.length;
  const more = current.length - shown.length;

  const blocks: unknown[] = [
    { type: "header", text: plain("Your RSVP pages") },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: plain("New RSVP page"),
          action_id: HOME_NEW_ACTION,
          style: "primary",
        },
      ],
    },
  ];
  if (shown.length === 0) {
    blocks.push({
      type: "section",
      text: mrkdwn(
        topLevel.length === 0
          ? "You don't organize any events yet."
          : "Nothing upcoming right now.",
      ),
    });
  }
  for (const event of shown)
    blocks.push(...eventBlocks(event, root, recent.get(event.id) ?? []));

  const left = [
    past > 0 ? `${past} past event${past === 1 ? "" : "s"}` : null,
    more > 0 ? `${more} more` : null,
  ].filter((part) => part !== null);
  if (left.length > 0) {
    blocks.push({
      type: "context",
      elements: [
        mrkdwn(
          `${left.join(" and ")}, <https://${root}/dashboard|see the dashboard>`,
        ),
      ],
    });
  }
  blocks.push(...goingBlocks(going, root, now));
  return { type: "home", blocks };
}

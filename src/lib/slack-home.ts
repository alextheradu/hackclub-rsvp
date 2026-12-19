import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { listEventsForUser, type EventSummary } from "@/lib/events";
import { formatEventWhen } from "@/lib/format";
import { escapeSlack, slackApi } from "@/lib/slack";

// Slack caps a Home view at 100 blocks, and each event takes three.
export const HOME_EVENT_LIMIT = 15;

export type HomeView = { type: "home"; blocks: unknown[] };

export type SlackHomeDeps = {
  slackApi: (method: string, body: Record<string, unknown>) => Promise<unknown>;
};

const REAL: SlackHomeDeps = { slackApi };

// slack_id isn't unique, so take the account signed in to most recently, as
// rsvpFromSlack does. A banned newest account doesn't fall back to an older
// one, or a ban could be dodged by keeping a second account around.
export async function findSlackUser(
  slackUserId: string,
): Promise<number | null> {
  const row = await q().maybe<{ id: string; banned: boolean }>(sql`
    SELECT id, banned_at IS NOT NULL AS banned FROM users
    WHERE slack_id = ${slackUserId}
    ORDER BY last_login_at DESC NULLS LAST, id DESC
    LIMIT 1`);
  return row && !row.banned ? Number(row.id) : null;
}

export async function publishHome(
  slackUserId: string,
  deps: SlackHomeDeps = REAL,
  root: string = rootDomain(),
  now: Date = new Date(),
): Promise<void> {
  const userId = await findSlackUser(slackUserId);
  const events = userId === null ? null : await listEventsForUser(userId);
  await deps.slackApi("views.publish", {
    user_id: slackUserId,
    view: homeView(events, root, now),
  });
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

// Drafts stay listed even once their date passes: they still need work.
function isPast(event: EventSummary, now: Date): boolean {
  if (event.cancelled) return true;
  const last = event.endsAt ?? event.startsAt;
  return event.published && last !== null && last < now;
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

function eventBlocks(event: EventSummary, root: string): unknown[] {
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
    {
      type: "actions",
      block_id: `event:${event.id}`,
      elements: [
        linkButton(
          "Open in dashboard",
          `https://${root}/dashboard/events/${event.slug}`,
          "home_open_dashboard",
        ),
      ],
    },
    { type: "divider" },
  ];
}

// events null is someone the app can't match to an account.
export function homeView(
  events: EventSummary[] | null,
  root: string,
  now: Date,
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

  const topLevel = events.filter((event) => event.parentId === null);
  const current = topLevel.filter((event) => !isPast(event, now));
  const shown = current.slice(0, HOME_EVENT_LIMIT);
  const past = topLevel.length - current.length;
  const more = current.length - shown.length;

  const blocks: unknown[] = [
    { type: "header", text: plain("Your RSVP pages") },
  ];
  if (shown.length === 0) {
    blocks.push({
      type: "section",
      text: mrkdwn(
        topLevel.length === 0
          ? "You don't organize any events yet."
          : "Nothing upcoming right now.",
      ),
      accessory: linkButton(
        "Create one",
        `https://${root}/dashboard/events/new`,
        "home_create_dashboard",
      ),
    });
  }
  for (const event of shown) blocks.push(...eventBlocks(event, root));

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
  return { type: "home", blocks };
}

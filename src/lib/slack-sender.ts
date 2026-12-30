import { checkEligibility, type Eligibility } from "@/lib/eligibility";
import { escapeSlack, inviteToChannel, postDm, SlackError } from "@/lib/slack";
import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { feedbackUrl } from "@/lib/feedback-token";
import { formatEventWhen } from "@/lib/format";
import { eventKey, eventUrl, type EventKind } from "@/lib/slug";
import type { Sender } from "@/lib/outbox-worker";

type NoticeKind =
  | "rsvp_confirmed"
  | "rsvp_waitlisted"
  | "waitlist_promoted"
  | "rsvp_removed"
  | "event_reminder"
  | "event_cancelled"
  | "event_changed"
  | "event_broadcast"
  | "feedback_request";

// status is what the person's RSVP has to be by the time the DM goes out.
const NOTICES: Record<
  NoticeKind,
  { status: readonly string[]; subject: (title: string, org: string) => string }
> = {
  rsvp_confirmed: {
    status: ["confirmed"],
    subject: (title) => `You're going to ${title}`,
  },
  rsvp_waitlisted: {
    status: ["waitlisted"],
    subject: (title) => `You're on the waitlist for ${title}`,
  },
  waitlist_promoted: {
    status: ["confirmed"],
    subject: (title) => `A spot opened up: you're going to ${title}`,
  },
  rsvp_removed: {
    status: ["cancelled"],
    subject: (title) => `The organizers removed your RSVP to ${title}`,
  },
  event_reminder: {
    status: ["confirmed"],
    subject: (title) => `Tomorrow: ${title}`,
  },
  event_cancelled: {
    status: ["confirmed", "waitlisted"],
    subject: (title) => `Cancelled: ${title}`,
  },
  event_changed: {
    status: ["confirmed", "waitlisted"],
    subject: (title) => `Updated: ${title}`,
  },
  event_broadcast: {
    status: ["confirmed", "waitlisted"],
    subject: (title, org) => `Update from ${org}: ${title}`,
  },
  feedback_request: {
    status: ["confirmed"],
    subject: (title) => `How was ${title}?`,
  },
};

// Added to a program's cancellation notice: people who joined its events
// get this one message instead of one per event.
const SUBS_CANCELLED_NOTE =
  "The events under it are cancelled too, so any RSVPs you made to those no longer apply either.";

function isNoticeKind(kind: string): kind is NoticeKind {
  return Object.hasOwn(NOTICES, kind);
}

// A broadcast without its text can never be sent, so fail it for good.
function broadcastMessage(
  kind: NoticeKind,
  payload: Record<string, unknown>,
): string | undefined {
  if (kind !== "event_broadcast") return undefined;
  if (typeof payload.message !== "string" || !payload.message)
    throw new SlackError("event_broadcast_missing_message", false);
  return payload.message;
}

export type SlackDeps = {
  postDm: (slackId: string, text: string, blocks?: unknown[]) => Promise<void>;
  inviteToChannel: (
    channelId: string,
    slackId: string,
  ) => Promise<"ok" | "already_in">;
  checkEligibility: (slackId: string) => Promise<Eligibility>;
};

// The interactivity route opens the feedback modal for this action.
export const FEEDBACK_ACTION_ID = "feedback_open";

const REAL: SlackDeps = { postDm, inviteToChannel, checkEligibility };

type SlackRow = {
  status: string;
  notifications_enabled: boolean;
  slack_id: string | null;
  slug: string;
  kind: EventKind;
  title: string;
  starts_at: Date | null;
  ends_at: Date | null;
  timezone: string;
  cancelled_at: Date | null;
  slack_channel_id: string | null;
  requires_verification: boolean;
  org_name: string;
  location_display: string | null;
  online_url: string | null;
  parent_slug: string | null;
  has_subs: boolean;
};

async function loadRsvp(rsvpId: unknown): Promise<SlackRow | undefined> {
  return q().maybe<SlackRow>(sql`
    SELECT r.status, r.notifications_enabled, u.slack_id,
           e.slug, e.kind, e.title, e.starts_at, e.ends_at, e.timezone,
           e.cancelled_at, e.slack_channel_id, e.requires_verification,
           o.name AS org_name, e.location_display, e.online_url,
           p.slug AS parent_slug,
           EXISTS (SELECT 1 FROM events s WHERE s.parent_id = e.id) AS has_subs
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    JOIN events e ON e.id = r.event_id
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN events p ON p.id = e.parent_id
    WHERE r.id = ${rsvpId}`);
}

async function sendInvite(
  row: SlackRow,
  payload: Record<string, unknown>,
  deps: SlackDeps,
): Promise<void> {
  if (!row.slack_id || !row.slack_channel_id) return;
  // Jobs carry the channel they were queued for. If the organizer has since
  // changed it, a newer job covers the new channel, so this one is stale.
  // Older jobs have no channelId and use the event's current channel.
  const queuedFor = payload.channelId;
  if (typeof queuedFor === "string" && queuedFor !== row.slack_channel_id)
    return;
  if (row.cancelled_at || row.status !== "confirmed") return;
  if (row.requires_verification) {
    const result = await deps.checkEligibility(row.slack_id);
    if (result !== "eligible")
      throw new SlackError(`not_eligible_${result}`, false);
  }
  await deps.inviteToChannel(row.slack_channel_id, row.slack_id);
}

async function sendDm(
  kind: NoticeKind,
  row: SlackRow,
  payload: Record<string, unknown>,
  deps: SlackDeps,
): Promise<void> {
  if (!row.slack_id || !row.notifications_enabled) return;
  if (row.cancelled_at && kind !== "event_cancelled") return;
  if (!NOTICES[kind].status.includes(row.status)) return;
  // A paused queue can hold a reminder past the event it is about.
  if (kind === "event_reminder" && row.starts_at && row.starts_at <= new Date())
    return;

  // Always the hackclub.rsvp address, even when the event has a custom
  // domain: Slack only unfurls links on our own domain, and the unfurl is
  // what carries the inline RSVP button.
  const url = eventUrl({ ...row, parentSlug: row.parent_slug }, rootDomain());
  const when = formatEventWhen(row.starts_at, row.ends_at, row.timezone);
  const subject = NOTICES[kind].subject(
    escapeSlack(row.title),
    escapeSlack(row.org_name),
  );
  if (kind === "feedback_request") {
    const web = feedbackUrl(Number(payload.rsvpId));
    const text = `*${subject}*\nTell the organizers how it went.`;
    return deps.postDm(row.slack_id, `${text}\n${web}`, [
      { type: "section", text: { type: "mrkdwn", text } },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            style: "primary",
            text: { type: "plain_text", text: "Give feedback" },
            action_id: FEEDBACK_ACTION_ID,
            value: String(payload.rsvpId),
          },
        ],
      },
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: `Or <${web}|answer on the web>.` }],
      },
    ]);
  }

  const message =
    broadcastMessage(kind, payload) ??
    (kind === "event_cancelled" && row.has_subs
      ? SUBS_CANCELLED_NOTE
      : undefined);
  const body = message ? `${escapeSlack(message)}\n` : "";
  // This DM is all they get, and the page may be blocked for them, so it says
  // when and where. The link is only for people who are going.
  const online =
    row.online_url && (row.status === "confirmed" ? row.online_url : "Online");
  const details =
    kind === "event_cancelled" || kind === "rsvp_removed"
      ? ""
      : [when, row.location_display, online]
          .filter((part) => part !== null)
          .map((part) => `${escapeSlack(part)}\n`)
          .join("");
  await deps.postDm(row.slack_id, `*${subject}*\n${body}${details}${url}`);
}

async function sendOrganizerInvite(
  payload: Record<string, unknown>,
  deps: SlackDeps,
): Promise<void> {
  const { userId, channelId } = payload;
  if (typeof channelId !== "string" || !channelId) {
    throw new SlackError("organizer_invite_missing_channel", false);
  }
  const user = await q().maybe<{ slack_id: string | null }>(sql`
    SELECT slack_id FROM users WHERE id = ${userId}`);
  if (!user?.slack_id) return;
  await deps.inviteToChannel(channelId, user.slack_id);
}

// Skipped without a linked Slack account, or if they were removed before
// it went out.
async function sendOrganizerAdded(
  payload: Record<string, unknown>,
  deps: SlackDeps,
): Promise<void> {
  const row = await q().maybe<{
    slack_id: string | null;
    slug: string;
    title: string;
    parent_slug: string | null;
    adder_name: string | null;
  }>(sql`
    SELECT u.slack_id, e.slug, e.title, p.slug AS parent_slug,
           COALESCE(a.slack_name, a.name) AS adder_name
    FROM event_organizers o
    JOIN users u ON u.id = o.user_id
    JOIN events e ON e.id = o.event_id
    LEFT JOIN events p ON p.id = e.parent_id
    LEFT JOIN users a ON a.id = o.added_by
    WHERE o.event_id = ${payload.eventId} AND o.user_id = ${payload.userId}`);
  if (!row?.slack_id) return;
  const url = `https://${rootDomain()}/dashboard/events/${eventKey({ slug: row.slug, parentSlug: row.parent_slug })}`;
  const title = escapeSlack(row.title);
  // Null once that account is gone.
  const adder = row.adder_name
    ? escapeSlack(row.adder_name)
    : "Another organizer";
  await deps.postDm(
    row.slack_id,
    `*You're an organizer of ${title} on hackclub.rsvp*\n${adder} added you as an organizer of ${title}. You can manage it from your dashboard.\n${url}`,
  );
}

// Skipped if the domain was removed (or failed) after the warning was queued.
async function sendDomainExpiring(
  payload: Record<string, unknown>,
  deps: SlackDeps,
): Promise<void> {
  const row = await q().maybe<{
    slack_id: string | null;
    host: string;
    expires_at: Date;
    slug: string;
    kind: EventKind;
    title: string;
  }>(sql`
    SELECT u.slack_id, d.host, d.expires_at, e.slug, e.kind, e.title
    FROM custom_domains d
    JOIN events e ON e.id = d.event_id
    JOIN users u ON u.id = ${payload.userId}
    WHERE d.id = ${payload.domainId} AND d.status = 'active'`);
  if (!row?.slack_id) return;
  const date = row.expires_at.toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  // Deliberately the hackclub.rsvp address: it is what keeps working after the
  // custom domain is gone.
  const url = eventUrl(row, rootDomain());
  await deps.postDm(
    row.slack_id,
    `*${row.host} expires on ${date}*\nCustom domains last 90 days. After that, ${escapeSlack(row.title)} stays up at the link below, and you can add the domain again from its dashboard. If you don't, delete its CNAME record.\n${url}`,
  );
}

export function slackSender(deps: SlackDeps = REAL): Sender {
  return async (job) => {
    if (job.kind === "organizer_added") {
      return sendOrganizerAdded(job.payload, deps);
    }
    if (job.kind === "domain_expiring") {
      return sendDomainExpiring(job.payload, deps);
    }
    if (job.kind === "organizer_invite") {
      return sendOrganizerInvite(job.payload, deps);
    }
    if (job.kind !== "channel_invite" && !isNoticeKind(job.kind)) {
      throw new SlackError(`unknown_kind_${job.kind}`, false);
    }
    const row = await loadRsvp(job.payload.rsvpId);
    if (!row) return;
    if (job.kind === "channel_invite")
      return sendInvite(row, job.payload, deps);
    return sendDm(job.kind, row, job.payload, deps);
  };
}

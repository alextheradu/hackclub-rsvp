import { checkEligibility, type Eligibility } from "@/lib/eligibility";
import { escapeSlack, inviteToChannel, postDm, SlackError } from "@/lib/slack";
import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { broadcastMessage, WANTED_STATUS } from "@/lib/email-sender";
import {
  renderEmail,
  renderOrganizerNotice,
  SUBS_CANCELLED_NOTE,
  type EmailKind,
  isEmailKind,
} from "@/lib/email-templates";
import { feedbackUrl } from "@/lib/feedback-token";
import { formatEventWhen } from "@/lib/format";
import { eventKey, eventUrl, type EventKind } from "@/lib/slug";
import type { Sender } from "@/lib/outbox-worker";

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
  email: string | null;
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
           o.name AS org_name, u.email, e.location_display, e.online_url,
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
  kind: EmailKind,
  row: SlackRow,
  payload: Record<string, unknown>,
  deps: SlackDeps,
): Promise<void> {
  if (!row.slack_id || !row.notifications_enabled) return;
  if (row.cancelled_at && kind !== "event_cancelled") return;
  if (!WANTED_STATUS[kind].includes(row.status)) return;

  // Always the hackclub.rsvp address, even when the event has a custom
  // domain: Slack only unfurls links on our own domain, and the unfurl is
  // what carries the inline RSVP button.
  const url = eventUrl({ ...row, parentSlug: row.parent_slug }, rootDomain());
  const when = formatEventWhen(row.starts_at, row.ends_at, row.timezone);
  const mail = renderEmail(kind, {
    name: null,
    eventTitle: escapeSlack(row.title),
    orgName: escapeSlack(row.org_name),
    when,
    url,
  });
  if (kind === "feedback_request") {
    const web = feedbackUrl(Number(payload.rsvpId));
    const text = `*${mail.subject}*\nTell the organizers how it went.`;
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
  // Without an email this DM is all they get, and the page may be blocked
  // for them, so it says when and where. As in the email, the link is only
  // for people who are going.
  const online =
    row.online_url && (row.status === "confirmed" ? row.online_url : "Online");
  const details =
    row.email || kind === "event_cancelled" || kind === "rsvp_removed"
      ? ""
      : [when, row.location_display, online]
          .filter((part) => part !== null)
          .map((part) => `${escapeSlack(part)}\n`)
          .join("");
  await deps.postDm(row.slack_id, `*${mail.subject}*\n${body}${details}${url}`);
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
  const notice = renderOrganizerNotice({
    name: null,
    eventTitle: escapeSlack(row.title),
    adderName: row.adder_name && escapeSlack(row.adder_name),
    url,
  });
  await deps.postDm(
    row.slack_id,
    `*${notice.subject}*\n${notice.body}\n${url}`,
  );
}

export function slackSender(deps: SlackDeps = REAL): Sender {
  return async (job) => {
    if (job.kind === "organizer_added") {
      return sendOrganizerAdded(job.payload, deps);
    }
    if (job.kind === "organizer_invite") {
      return sendOrganizerInvite(job.payload, deps);
    }
    if (job.kind !== "channel_invite" && !isEmailKind(job.kind)) {
      throw new SlackError(`unknown_kind_${job.kind}`, false);
    }
    const row = await loadRsvp(job.payload.rsvpId);
    if (!row) return;
    if (job.kind === "channel_invite")
      return sendInvite(row, job.payload, deps);
    return sendDm(job.kind, row, job.payload, deps);
  };
}

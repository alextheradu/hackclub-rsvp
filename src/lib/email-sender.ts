import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import {
  isEmailKind,
  renderDomainExpiring,
  renderEmail,
  renderOrganizerNotice,
  SUBS_CANCELLED_NOTE,
  type EmailKind,
} from "@/lib/email-templates";
import { feedbackUrl } from "@/lib/feedback-token";
import { formatEventWhen } from "@/lib/format";
import type { MailTransport } from "@/lib/mail";
import type { OutboxJob } from "@/lib/outbox";
import type { Sender } from "@/lib/outbox-worker";
import { eventKey, eventUrl, type EventKind } from "@/lib/slug";

export const WANTED_STATUS: Record<EmailKind, readonly string[]> = {
  rsvp_confirmed: ["confirmed"],
  rsvp_waitlisted: ["waitlisted"],
  waitlist_promoted: ["confirmed"],
  rsvp_removed: ["cancelled"],
  event_reminder: ["confirmed"],
  event_cancelled: ["confirmed", "waitlisted"],
  event_changed: ["confirmed", "waitlisted"],
  event_broadcast: ["confirmed", "waitlisted"],
  feedback_request: ["confirmed"],
};

// A broadcast without its text can never be sent, so fail it for good.
export function broadcastMessage(
  kind: EmailKind,
  payload: Record<string, unknown>,
): string | undefined {
  if (kind !== "event_broadcast") return undefined;
  if (typeof payload.message !== "string" || !payload.message)
    throw new Error("event_broadcast_missing_message");
  return payload.message;
}

// Skipped if the domain was removed (or failed) after the warning was queued.
async function sendDomainExpiring(
  job: OutboxJob,
  transport: MailTransport,
  from: string,
): Promise<void> {
  const row = await q().maybe<{
    host: string;
    expires_at: Date;
    email: string;
    name: string | null;
    slug: string;
    kind: EventKind;
    title: string;
  }>(sql`
    SELECT d.host, d.expires_at, u.email, COALESCE(u.slack_name, u.name) AS name, e.slug, e.kind, e.title
    FROM custom_domains d
    JOIN events e ON e.id = d.event_id
    JOIN users u ON u.id = ${job.payload.userId}
    WHERE d.id = ${job.payload.domainId} AND d.status = 'active'`);
  if (!row) return;

  const mail = renderDomainExpiring({
    name: row.name,
    host: row.host,
    eventTitle: row.title,
    expiresAt: row.expires_at,
    // Deliberately the hackclub.rsvp address: it is what keeps working
    // after the custom domain is gone.
    fallbackUrl: eventUrl(row, rootDomain()),
  });
  await transport.sendMail({ from, to: row.email, ...mail });
}

type OrganizerRow = {
  email: string;
  name: string | null;
  slug: string;
  title: string;
  parent_slug: string | null;
  adder_name: string | null;
};

function manageUrl(row: OrganizerRow): string {
  return `https://${rootDomain()}/dashboard/events/${eventKey({ slug: row.slug, parentSlug: row.parent_slug })}`;
}

// Skipped if they were removed before it went out.
async function sendOrganizerAdded(
  job: OutboxJob,
  transport: MailTransport,
  from: string,
): Promise<void> {
  const row = await q().maybe<OrganizerRow>(sql`
    SELECT u.email, COALESCE(u.slack_name, u.name) AS name, e.slug, e.title,
           p.slug AS parent_slug, COALESCE(a.slack_name, a.name) AS adder_name
    FROM event_organizers o
    JOIN users u ON u.id = o.user_id
    JOIN events e ON e.id = o.event_id
    LEFT JOIN events p ON p.id = e.parent_id
    LEFT JOIN users a ON a.id = o.added_by
    WHERE o.event_id = ${job.payload.eventId} AND o.user_id = ${job.payload.userId}`);
  if (!row) return;
  const mail = renderOrganizerNotice({
    name: row.name,
    eventTitle: row.title,
    adderName: row.adder_name,
    url: manageUrl(row),
  });
  await transport.sendMail({ from, to: row.email, ...mail });
}

// Skipped if the invite was cancelled or already accepted.
async function sendOrganizerInvited(
  job: OutboxJob,
  transport: MailTransport,
  from: string,
): Promise<void> {
  const row = await q().maybe<OrganizerRow>(sql`
    SELECT i.email, NULL AS name, e.slug, e.title, p.slug AS parent_slug,
           COALESCE(a.slack_name, a.name) AS adder_name
    FROM event_invites i
    JOIN events e ON e.id = i.event_id
    LEFT JOIN events p ON p.id = e.parent_id
    LEFT JOIN users a ON a.id = i.invited_by
    WHERE i.id = ${job.payload.inviteId}`);
  if (!row) return;
  const returnTo = `/dashboard/events/${eventKey({ slug: row.slug, parentSlug: row.parent_slug })}`;
  const mail = renderOrganizerNotice({
    name: null,
    eventTitle: row.title,
    adderName: row.adder_name,
    url: `https://${rootDomain()}/login?returnTo=${encodeURIComponent(returnTo)}`,
    invited: true,
  });
  await transport.sendMail({ from, to: row.email, ...mail });
}

export function emailSender(transport: MailTransport, from: string): Sender {
  return async (job) => {
    if (job.kind === "domain_expiring")
      return sendDomainExpiring(job, transport, from);
    if (job.kind === "organizer_added")
      return sendOrganizerAdded(job, transport, from);
    if (job.kind === "organizer_invited")
      return sendOrganizerInvited(job, transport, from);
    if (!isEmailKind(job.kind))
      throw new Error(`unknown email kind: ${job.kind}`);

    const row = await q().maybe<{
      status: string;
      notifications_enabled: boolean;
      email: string | null;
      name: string | null;
      slug: string;
      kind: EventKind;
      title: string;
      starts_at: Date | null;
      ends_at: Date | null;
      timezone: string;
      location_display: string | null;
      online_url: string | null;
      cancelled_at: Date | null;
      org_name: string;
      custom_host: string | null;
      parent_slug: string | null;
      has_subs: boolean;
    }>(sql`
      SELECT r.status, r.notifications_enabled, u.email, COALESCE(u.slack_name, u.name) AS name,
             e.slug, e.kind, e.title, e.starts_at, e.ends_at, e.timezone, e.cancelled_at,
             e.location_display, e.online_url,
             o.name AS org_name,
             -- Same rule as getEventBySlug: active and not past its expiry.
             (SELECT d.host FROM custom_domains d
              WHERE d.event_id = COALESCE(e.parent_id, e.id) AND d.status = 'active'
                AND d.expires_at > now()) AS custom_host,
             p.slug AS parent_slug,
             EXISTS (SELECT 1 FROM events s WHERE s.parent_id = e.id) AS has_subs
      FROM rsvps r
      JOIN users u ON u.id = r.user_id
      JOIN events e ON e.id = r.event_id
      JOIN orgs o ON o.id = e.org_id
      LEFT JOIN events p ON p.id = e.parent_id
      WHERE r.id = ${job.payload.rsvpId}`);
    if (!row) return;
    if (!row.notifications_enabled) return;
    // Slack-only: the DM for the same notice has everything.
    if (!row.email) return;
    if (row.cancelled_at && job.kind !== "event_cancelled") return;
    if (!WANTED_STATUS[job.kind].includes(row.status)) return;
    // A paused queue can hold a reminder past the event it is about.
    if (
      job.kind === "event_reminder" &&
      row.starts_at &&
      row.starts_at <= new Date()
    )
      return;

    // The link is only for people who are going, so the waitlist gets "Online".
    const online =
      row.online_url &&
      (row.status === "confirmed" ? row.online_url : "Online");

    const mail = renderEmail(job.kind, {
      message: broadcastMessage(job.kind, job.payload),
      extra:
        job.kind === "event_cancelled" && row.has_subs
          ? SUBS_CANCELLED_NOTE
          : undefined,
      feedbackUrl:
        job.kind === "feedback_request"
          ? feedbackUrl(Number(job.payload.rsvpId))
          : undefined,
      name: row.name,
      eventTitle: row.title,
      orgName: row.org_name,
      when: formatEventWhen(row.starts_at, row.ends_at, row.timezone),
      where: [row.location_display, online].filter(Boolean).join(" · ") || null,
      url: eventUrl(
        { ...row, customHost: row.custom_host, parentSlug: row.parent_slug },
        rootDomain(),
      ),
    });
    await transport.sendMail({ from, to: row.email, ...mail });
  };
}

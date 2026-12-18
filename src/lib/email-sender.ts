import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import {
  isEmailKind,
  renderDomainExpiring,
  renderEmail,
  SUBS_CANCELLED_NOTE,
  type EmailKind,
} from "@/lib/email-templates";
import { feedbackUrl } from "@/lib/feedback-token";
import { formatEventWhen } from "@/lib/format";
import type { MailTransport } from "@/lib/mail";
import type { OutboxJob } from "@/lib/outbox";
import type { Sender } from "@/lib/outbox-worker";
import { eventUrl, type EventKind } from "@/lib/slug";

export const WANTED_STATUS: Record<EmailKind, readonly string[]> = {
  rsvp_confirmed: ["confirmed"],
  rsvp_waitlisted: ["waitlisted"],
  waitlist_promoted: ["confirmed"],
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

export function emailSender(transport: MailTransport, from: string): Sender {
  return async (job) => {
    if (job.kind === "domain_expiring")
      return sendDomainExpiring(job, transport, from);
    if (!isEmailKind(job.kind))
      throw new Error(`unknown email kind: ${job.kind}`);

    const row = await q().maybe<{
      status: string;
      notifications_enabled: boolean;
      email: string;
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
    if (row.cancelled_at && job.kind !== "event_cancelled") return;
    if (!WANTED_STATUS[job.kind].includes(row.status)) return;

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
      where:
        [row.location_display, row.online_url].filter(Boolean).join(" · ") ||
        null,
      url: eventUrl(
        { ...row, customHost: row.custom_host, parentSlug: row.parent_slug },
        rootDomain(),
      ),
    });
    await transport.sendMail({ from, to: row.email, ...mail });
  };
}

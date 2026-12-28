export type EmailKind =
  | "rsvp_confirmed"
  | "rsvp_waitlisted"
  | "waitlist_promoted"
  | "rsvp_removed"
  | "event_reminder"
  | "event_cancelled"
  | "event_changed"
  | "event_broadcast"
  | "feedback_request";

export type EmailContext = {
  name: string | null;
  eventTitle: string;
  orgName: string;
  when: string;
  where?: string | null;
  // The organizer's own text; replaces the stock body (event_broadcast).
  message?: string;
  // One more line after the body, e.g. that a cancelled program's events
  // went with it.
  extra?: string;
  // Signed no-login link to the feedback form (feedback_request).
  feedbackUrl?: string;
  url: string;
};

const COPY: Record<
  EmailKind,
  { subject: (title: string, org: string) => string; body: string }
> = {
  rsvp_confirmed: {
    subject: (title) => `You're going to ${title}`,
    body: "You're on the RSVP list. See you there!",
  },
  rsvp_waitlisted: {
    subject: (title) => `You're on the waitlist for ${title}`,
    body: "The event is full as of now. If a spot opens, we'll let you know either via email or slack and move you into the RSVP list.",
  },
  waitlist_promoted: {
    subject: (title) => `A spot opened up: you're going to ${title}`,
    body: "You've been moved off the waitlist. You're going! Yippee!",
  },
  rsvp_removed: {
    subject: (title) => `The organizers removed your RSVP to ${title}`,
    body: "You're not on the list any more. If that seems wrong, ask the organizers.",
  },
  event_reminder: {
    subject: (title) => `Tomorrow: ${title}`,
    body: "Just a reminder that the event is tomorrow. See you there!",
  },
  event_cancelled: {
    subject: (title) => `Cancelled: ${title}`,
    body: "The organizers cancelled this event, so your RSVP no longer applies. Sorry about that!",
  },
  event_changed: {
    subject: (title) => `Updated: ${title}`,
    body: "Heads up: the organizers changed when or where this happens. Here are the latest details.",
  },
  event_broadcast: {
    subject: (title, org) => `Update from ${org}: ${title}`,
    body: "",
  },
  feedback_request: {
    subject: (title) => `How was ${title}?`,
    body: "Thanks for coming! Tell the organizers how it went. It takes ten seconds.",
  },
};

// Added to a program's cancellation notice: people who joined its events
// get this one message instead of one per event.
export const SUBS_CANCELLED_NOTE =
  "The events under it are cancelled too, so any RSVPs you made to those no longer apply either.";

export function isEmailKind(kind: string): kind is EmailKind {
  return Object.hasOwn(COPY, kind);
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderEmail(kind: EmailKind, ctx: EmailContext) {
  const copy = COPY[kind];
  const body = ctx.message ?? copy.body;
  const greeting = ctx.name ? `Hey ${ctx.name},` : "Hey,";
  const cancel =
    "Can't make it? Cancel from the event page so someone else can have your spot.";
  const showCancel =
    kind !== "rsvp_waitlisted" &&
    kind !== "rsvp_removed" &&
    kind !== "event_cancelled" &&
    kind !== "feedback_request";

  const text = [
    greeting,
    "",
    body,
    ...(ctx.extra ? ["", ctx.extra] : []),
    ...(ctx.feedbackUrl ? ["", `Give feedback: ${ctx.feedbackUrl}`] : []),
    "",
    `${ctx.eventTitle}`,
    `${ctx.orgName} · ${ctx.when}`,
    ...(ctx.where ? [ctx.where] : []),
    ctx.url,
    ...(showCancel ? ["", cancel] : []),
  ].join("\n");

  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body).replace(/\n/g, "<br>")}</p>`,
    ...(ctx.extra ? [`<p>${escapeHtml(ctx.extra)}</p>`] : []),
    ...(ctx.feedbackUrl
      ? [
          `<p><a href="${escapeHtml(ctx.feedbackUrl)}"><strong>Give feedback</strong></a></p>`,
        ]
      : []),
    `<p><strong>${escapeHtml(ctx.eventTitle)}</strong><br>${escapeHtml(ctx.orgName)} · ${escapeHtml(ctx.when)}${ctx.where ? `<br>${escapeHtml(ctx.where)}` : ""}</p>`,
    `<p><a href="${escapeHtml(ctx.url)}">View event</a></p>`,
    ...(showCancel ? [`<p style="color:#666">${escapeHtml(cancel)}</p>`] : []),
  ].join("\n");

  return {
    subject: copy.subject(ctx.eventTitle, ctx.orgName),
    text,
    html,
  };
}

export type DomainExpiringContext = {
  name: string | null;
  host: string;
  eventTitle: string;
  expiresAt: Date;
  fallbackUrl: string;
};

// Goes to organizers, not attendees, so it has its own shape and copy.
export function renderDomainExpiring(ctx: DomainExpiringContext) {
  const greeting = ctx.name ? `Hey ${ctx.name},` : "Hey,";
  const date = ctx.expiresAt.toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  const body = `The custom domain ${ctx.host} for ${ctx.eventTitle} expires on ${date}. Custom domains last 90 days.`;
  const after =
    "After that the domain stops working. The event stays up at the link below, and you can add the domain again from the event's dashboard. If you don't, delete its CNAME record.";

  const text = [greeting, "", body, "", after, "", ctx.fallbackUrl].join("\n");
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p>${escapeHtml(after)}</p>`,
    `<p><a href="${escapeHtml(ctx.fallbackUrl)}">${escapeHtml(ctx.fallbackUrl)}</a></p>`,
  ].join("\n");

  return { subject: `${ctx.host} expires on ${date}`, text, html };
}

export type OrganizerNoticeContext = {
  name: string | null;
  eventTitle: string;
  // Who added them; null once that account is gone.
  adderName: string | null;
  url: string;
  // Invited by email, not signed in yet.
  invited?: boolean;
};

// To someone made a co-organizer of an event. body is reused by the Slack DM.
export function renderOrganizerNotice(ctx: OrganizerNoticeContext) {
  const greeting = ctx.name ? `Hey ${ctx.name},` : "Hey,";
  const body = `${ctx.adderName ?? "Another organizer"} added you as an organizer of ${ctx.eventTitle}. You can manage it from your dashboard.`;
  const signIn = ctx.invited
    ? "Sign in with this email address to start."
    : null;
  const link = ctx.invited ? "Sign in" : "Open your dashboard";

  const text = [
    greeting,
    "",
    body,
    ...(signIn ? ["", signIn] : []),
    "",
    ctx.url,
  ].join("\n");
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    ...(signIn ? [`<p>${escapeHtml(signIn)}</p>`] : []),
    `<p><a href="${escapeHtml(ctx.url)}">${link}</a></p>`,
  ].join("\n");

  return {
    // An invite can go to anyone's address, so its subject is only ours.
    subject: ctx.invited
      ? "You're invited to organize an event on hackclub.rsvp"
      : `You're an organizer of ${ctx.eventTitle} on hackclub.rsvp`,
    body,
    text,
    html,
  };
}

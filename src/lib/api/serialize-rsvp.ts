import type { RsvpRecord } from "@/lib/rsvps";

// The public shape of an RSVP, for API responses and webhook payloads. Its own
// module so rsvps.ts can use it without importing the rest of the API layer.
export function serializeRsvp(rsvp: RsvpRecord) {
  return {
    id: rsvp.id,
    status: rsvp.status,
    created_at: rsvp.createdAt.toISOString(),
    status_changed_at: rsvp.statusChangedAt.toISOString(),
    attendee: {
      name: rsvp.name,
      email: rsvp.email,
      slack_id: rsvp.slackId,
    },
    answers: rsvp.answers,
  };
}

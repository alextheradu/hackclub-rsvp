import type { ApiErrorCode } from "@/lib/api/http";

export const API_BASE = "https://hackclub.rsvp/api/v1";

export const MCP_URL = "https://hackclub.rsvp/api/mcp";
export const mcpCommand = `claude mcp add --transport http hackclub-rsvp ${MCP_URL} \\
  --header "Authorization: Bearer $RSVP_KEY"`;
export const mcpConfig = `{
  "mcpServers": {
    "hackclub-rsvp": {
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer \${env:RSVP_KEY}" }
    }
  }
}`;

export type Method = "GET" | "POST" | "PATCH" | "DELETE";

// The keyed and public endpoints, for the table on /docs.
// anchor is the section of /docs that explains it.
export const ENDPOINTS: {
  method: Method;
  path: string;
  auth: "None" | "API key";
  what: string;
  anchor: string;
}[] = [
  {
    method: "GET",
    path: "/events",
    auth: "API key",
    what: "List your events",
    anchor: "your-events",
  },
  {
    method: "POST",
    path: "/events",
    auth: "API key",
    what: "Create a draft event",
    anchor: "create-event",
  },
  {
    method: "PATCH",
    path: "/events/{slug}",
    auth: "API key",
    what: "Edit an event",
    anchor: "edit-event",
  },
  {
    method: "POST",
    path: "/events/{slug}/publish",
    auth: "API key",
    what: "Publish a draft",
    anchor: "publish-event",
  },
  {
    method: "GET",
    path: "/feed.xml",
    auth: "None",
    what: "RSS feed of every event",
    anchor: "feed",
  },
  {
    method: "GET",
    path: "/events/{slug}",
    auth: "None",
    what: "Event details and availability",
    anchor: "read-event",
  },
  {
    method: "GET",
    path: "/events/{slug}/rsvps",
    auth: "API key",
    what: "List attendees, paginated",
    anchor: "list",
  },
  {
    method: "GET",
    path: "/events/{slug}/rsvps/lookup",
    auth: "API key",
    what: "Check if one person is registered",
    anchor: "lookup",
  },
  {
    method: "GET",
    path: "/events/{slug}/changes",
    auth: "API key",
    what: "Who registered or cancelled since you last asked",
    anchor: "changes",
  },
  {
    method: "GET",
    path: "/events/{slug}/feed.xml",
    auth: "None",
    what: "RSS feed of one event",
    anchor: "feed",
  },
  {
    method: "POST",
    path: "/events/{slug}/rsvps",
    auth: "API key",
    what: "RSVP a signed-in attendee",
    anchor: "create",
  },
  {
    method: "GET",
    path: "/events/{slug}/rsvps/{id}",
    auth: "API key",
    what: "Read one RSVP",
    anchor: "cancel",
  },
  {
    method: "DELETE",
    path: "/events/{slug}/rsvps/{id}",
    auth: "API key",
    what: "Cancel an RSVP",
    anchor: "cancel",
  },
];

// For the errors table on /docs and the OpenAPI document.
export const ERRORS: [number, ApiErrorCode, string][] = [
  [
    400,
    "invalid_request",
    "A parameter or the body is wrong. The message says which.",
  ],
  [401, "unauthorized", "The API key is missing, wrong or revoked."],
  [401, "invalid_attendee_token", "Hack Club Auth rejected hca_access_token."],
  [
    403,
    "forbidden",
    "You don't organize this event, or the key is an older one for a single event.",
  ],
  [403, "read_only_key", "The API key can only read."],
  [
    403,
    "not_eligible",
    "The event needs Hack Club verification and the attendee lacks it.",
  ],
  [403, "own_event", "Organizers can't RSVP to their own event."],
  [403, "attendee_banned", "The attendee's account is suspended."],
  [
    403,
    "parent_rsvp_required",
    "A sub-event whose program wants an RSVP to the program first.",
  ],
  [
    404,
    "not_found",
    "No such event, the event is still a draft, or the event has no RSVP with that id.",
  ],
  [409, "event_cancelled", "The event was cancelled."],
  [409, "rsvps_closed", "The event is over, or its RSVPs closed."],
  [409, "rsvps_not_open", "RSVPs open later, at rsvps_open_at."],
  [
    422,
    "attendee_email_missing",
    "A first-time attendee's token lacks the email scope.",
  ],
  [
    422,
    "invalid_answers",
    "Answers to the event's questions are missing or invalid. error.fields says which.",
  ],
  [
    422,
    "invalid_event",
    "An event field is wrong. error.field says which, and the message says why.",
  ],
  [429, "rate_limited", "Too many requests. Wait for Retry-After seconds."],
  [
    503,
    "auth_unavailable",
    "Hack Club Auth couldn't be reached. Nothing was created, so retry.",
  ],
];

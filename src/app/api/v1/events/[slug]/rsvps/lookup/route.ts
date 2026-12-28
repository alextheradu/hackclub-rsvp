import { apiError, authorizeEvent, json, serializeRsvp } from "@/lib/api/http";
import { findRsvpByPerson } from "@/lib/rsvps";

const SLACK_ID = /^[UW][A-Z0-9]{2,30}$/;
const EMAIL_MAX_LENGTH = 320;

// Whether one person is registered. Always 200 for a well-formed question:
// "never RSVPed" is an answer, and a 404 would read the same as a wrong slug.
export async function GET(
  request: Request,
  ctx: RouteContext<"/api/v1/events/[slug]/rsvps/lookup">,
) {
  const { slug } = await ctx.params;
  const access = await authorizeEvent(request, slug);
  if (!access.ok) return access.response;

  const params = new URL(request.url).searchParams;
  const slackId = params.get("slack_id")?.trim();
  const email = params.get("email")?.trim();
  if (Boolean(slackId) === Boolean(email)) {
    return apiError(400, "invalid_request", "Send either slack_id or email.");
  }
  if (slackId && !SLACK_ID.test(slackId)) {
    return apiError(
      400,
      "invalid_request",
      "slack_id must be a Slack member ID, like U0123ABC.",
    );
  }
  // An unescaped + in a query string arrives as a space, and would quietly
  // answer "not registered" for someone who is.
  if (
    email &&
    (email.length > EMAIL_MAX_LENGTH || !/^[^\s@]+@[^\s@]+$/.test(email))
  ) {
    return apiError(
      400,
      "invalid_request",
      "email must be an email address, URL-encoded (a + is %2B).",
    );
  }

  const rsvp = await findRsvpByPerson(
    access.event.id,
    slackId ? { slackId } : { email: email! },
  );
  return json({
    registered: rsvp !== null && rsvp.status !== "cancelled",
    rsvp: rsvp && serializeRsvp(rsvp),
  });
}

import { EVENT_NOT_FOUND, limitByIp } from "@/lib/api/http";
import { rootDomain } from "@/lib/domain";
import { latestPublicChanges, type PublicChange } from "@/lib/rsvp-changes";
import { eventUrl } from "@/lib/slug";

const FEED_LENGTH = 50;

type Feed = {
  title: string;
  description: string;
  link: string;
  // Leave out for every published event.
  eventId?: number;
};

// Organizers type the titles, so also drop the control characters XML can't
// hold even when escaped: one would make the whole feed unreadable.
function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function headline({ type, status, event }: PublicChange): string {
  if (type === "rsvp.cancelled") return `Someone cancelled for ${event.title}`;
  if (type === "rsvp.promoted")
    return `Someone got off the waitlist for ${event.title}`;
  return status === "waitlisted"
    ? `Someone joined the waitlist for ${event.title}`
    : `Someone registered for ${event.title}`;
}

// RSS 2.0, open to anyone. find returns null when there is no such event.
export async function feedResponse(
  request: Request,
  find: () => Promise<Feed | null>,
): Promise<Response> {
  const limited = await limitByIp(request);
  if (limited) return limited;
  const feed = await find();
  if (!feed) return EVENT_NOT_FOUND();

  const changes = await latestPublicChanges(FEED_LENGTH, feed.eventId ?? null);
  const items = changes.map(
    (change) => `
    <item>
      <title>${xml(headline(change))}</title>
      <link>${xml(eventUrl(change.event, rootDomain()))}</link>
      <guid isPermaLink="false">rsvp-${change.id}-${change.type}</guid>
      <pubDate>${change.at.toUTCString()}</pubDate>
    </item>`,
  );
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${xml(feed.title)}</title>
    <link>${xml(feed.link)}</link>
    <description>${xml(feed.description)}</description>
    <ttl>15</ttl>${items.join("")}
  </channel>
</rss>
`;
  return new Response(body, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=60",
    },
  });
}

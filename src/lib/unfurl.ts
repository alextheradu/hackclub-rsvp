import { rootDomain } from "@/lib/domain";
import { formatEventWhen } from "@/lib/format";
import { withoutBold } from "@/lib/rich-text";
import { escapeSlack } from "@/lib/slack";
import { parseEventKey } from "@/lib/slug";
import type { EventTheme } from "@/lib/theme";

// Only links on our own domain unfurl: slug.root, events.root/slug and
// root/slug, each optionally followed by /<sub> for a sub-RSVP. Custom
// domains can't be registered with Slack (5-domain cap).
// Returns the event's key: "my-ysws", or "my-ysws.kickoff" for a sub-RSVP.
export function parseEventLink(
  link: string,
  root: string = rootDomain(),
): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.port || url.username || url.password) return null;

  const host = url.hostname;
  const path = url.pathname.replace(/\/+$/, "");
  let key: string | undefined;
  if (host === root || host === `events.${root}`) {
    const [, slug, sub] = path.match(/^\/([^/]+)(?:\/([^/]+))?$/) ?? [];
    key = sub ? `${slug}.${sub}` : slug;
  } else if (host.endsWith(`.${root}`)) {
    const slug = host.slice(0, -(root.length + 1));
    const sub = path.match(/^\/([^/]+)$/)?.[1];
    if (path === "" || sub) key = sub ? `${slug}.${sub}` : slug;
  }
  return key && parseEventKey(key) ? key : null;
}

export type UnfurlEvent = {
  id: number;
  title: string;
  orgName: string;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string;
  locationDisplay: string | null;
  capacity: number | null;
  confirmed: number;
  cancelled: boolean;
  // RSVPs are closed for good.
  ended: boolean;
  // When RSVPs open, while they haven't yet.
  opensAt: Date | null;
  description: string | null;
  // The program's, for a sub-RSVP: it wears its program's design.
  theme: EventTheme;
  logoUrl: string | null;
  // The link-preview card (src/lib/link-preview.tsx).
  imageUrl: string;
};

// verbatim: Slack otherwise turns a bare "@here" into a real mention.
type TextObject = {
  type: "plain_text" | "mrkdwn";
  text: string;
  verbatim?: boolean;
};
type Button = {
  type: "button";
  text: TextObject;
  action_id: string;
  value?: string;
  url?: string;
  style?: "primary" | "danger";
};
type Image = { type: "image"; image_url: string; alt_text: string };
export type SlackBlock =
  | { type: "section"; text: TextObject; accessory?: Image }
  | Image
  | { type: "context"; elements: TextObject[] }
  | { type: "actions"; elements: Button[] };

export type UnfurlPayload = { blocks: SlackBlock[] };

function availability(event: UnfurlEvent): string | null {
  if (event.cancelled) return "This event was cancelled.";
  if (event.ended) return "RSVPs are closed.";
  if (event.opensAt)
    return `RSVPs open ${formatEventWhen(event.opensAt, null, event.timezone)}`;
  if (event.capacity === null) return null;
  const left = Math.max(event.capacity - event.confirmed, 0);
  if (left === 0) return "Full. RSVP to join the waitlist.";
  return `${left} ${left === 1 ? "spot" : "spots"} left`;
}

const BLURB_MAX = 200;
const BUTTON_STYLE = {
  green: "primary",
  red: "danger",
  gray: undefined,
} as const;

// The organizer's blurb, else the description's first two lines, so the
// unfurl says what the event is.
function about(event: UnfurlEvent): string | null {
  if (event.theme.slackBlurb) return event.theme.slackBlurb;
  const lines = withoutBold(event.description ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join("\n");
  if (!lines) return null;
  // By code point, so an emoji is never split into half a surrogate pair.
  const chars = Array.from(lines);
  return chars.length > BLURB_MAX
    ? `${chars.slice(0, BLURB_MAX - 1).join("")}…`
    : lines;
}

export function buildUnfurl(event: UnfurlEvent, url: string): UnfurlPayload {
  const details = [
    formatEventWhen(event.startsAt, event.endsAt, event.timezone),
    event.locationDisplay,
    // The page's "Hosted by" switch hides it here too.
    event.theme.showHost && event.orgName,
    availability(event),
  ].filter((part): part is string => Boolean(part));

  const blurb = about(event);
  // Slack can't show WebP.
  const logo =
    event.logoUrl && /\.(png|jpe?g)$/i.test(event.logoUrl)
      ? event.logoUrl
      : null;
  const blocks: SlackBlock[] = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        verbatim: true,
        text: `*${escapeSlack(event.title)}*${blurb ? `\n${escapeSlack(blurb)}` : ""}`,
      },
      ...(logo && {
        accessory: {
          type: "image",
          image_url: logo,
          alt_text: `${event.title} logo`,
        },
      }),
    },
    ...(event.theme.slackImage
      ? [
          {
            type: "image" as const,
            image_url: event.imageUrl,
            alt_text: event.title,
          },
        ]
      : []),
    {
      type: "context",
      elements: details.map((text) => ({ type: "plain_text", text })),
    },
  ];

  const buttons: Button[] = [];
  if (!event.cancelled && !event.ended && !event.opensAt) {
    const full = event.capacity !== null && event.confirmed >= event.capacity;
    buttons.push({
      type: "button",
      text: {
        type: "plain_text",
        text: full ? "Join waitlist" : (event.theme.buttonLabel ?? "RSVP"),
      },
      action_id: "rsvp",
      value: String(event.id),
      ...(BUTTON_STYLE[event.theme.slackButton] && {
        style: BUTTON_STYLE[event.theme.slackButton],
      }),
    });
  }
  buttons.push({
    type: "button",
    text: { type: "plain_text", text: "View event" },
    action_id: "view_event",
    url,
  });
  blocks.push({ type: "actions", elements: buttons });

  return { blocks };
}

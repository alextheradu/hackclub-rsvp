import { q, sql } from "@/lib/db";
import { rootDomain } from "@/lib/domain";
import { checkEligibility } from "@/lib/eligibility";
import { parseQuestions, type Question } from "@/lib/questions";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { rsvpWindow } from "@/lib/rsvp-window";
import { createRsvp, RSVP_ERROR_MESSAGES } from "@/lib/rsvps";
import {
  escapeSlack,
  fetchSlackProfile,
  slackApi,
  SlackError,
} from "@/lib/slack";
import { readAnswers, rsvpDoneView, rsvpView } from "@/lib/slack-rsvp-form";
import { eventPreviewUrl } from "@/lib/link-preview";
import { logoUrl, parseEventKey, type EventKind } from "@/lib/slug";
import { parseTheme } from "@/lib/theme";
import {
  buildUnfurl,
  parseEventLink,
  type UnfurlEvent,
  type UnfurlPayload,
} from "@/lib/unfurl";
import { createSlackOnlyUser } from "@/lib/users";

// Slack sends at most a handful of links per message; cap it anyway.
const MAX_LINKS = 10;

export type LinkSharedEvent = {
  type: "link_shared";
  channel?: string;
  message_ts?: string;
  unfurl_id?: string;
  source?: string;
  links?: { domain?: string; url?: string }[];
};

export type ChatUnfurl = (args: Record<string, unknown>) => Promise<unknown>;

const realChatUnfurl: ChatUnfurl = (args) => slackApi("chat.unfurl", args);

// key is what parseEventLink returns. A sub-RSVP unfurls only once it and
// its program are both published, the same rule as its page.
async function loadUnfurlEvent(
  key: string,
  root: string,
): Promise<UnfurlEvent | null> {
  const parsed = parseEventKey(key);
  if (!parsed) return null;
  const { slug, sub } = parsed;
  const row = await q().maybe<{
    id: string;
    parent_id: string | null;
    title: string;
    org_name: string;
    starts_at: Date | null;
    ends_at: Date | null;
    rsvps_open_at: Date | null;
    rsvps_close_at: Date | null;
    timezone: string;
    location_display: string | null;
    capacity: number | null;
    confirmed: number;
    cancelled: boolean;
    slug: string;
    kind: EventKind;
    description: string | null;
    theme: unknown;
    logo_key: string | null;
    parent_slug: string | null;
    parent_kind: EventKind | null;
    parent_title: string | null;
    parent_theme: unknown;
    parent_logo_key: string | null;
  }>(sql`
    SELECT e.id, e.parent_id, e.title, o.name AS org_name, e.starts_at, e.ends_at, e.timezone,
           e.rsvps_open_at, e.rsvps_close_at, e.location_display, e.capacity, e.slug, e.kind, e.description,
           e.theme, e.logo_key, p.slug AS parent_slug, p.kind AS parent_kind,
           p.title AS parent_title, p.theme AS parent_theme,
           p.logo_key AS parent_logo_key,
           (SELECT count(*)::int FROM rsvps r
            WHERE r.event_id = e.id AND r.status = 'confirmed') AS confirmed,
           e.cancelled_at IS NOT NULL AS cancelled
    FROM events e
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN events p ON p.id = e.parent_id
    WHERE ((${sub}::text IS NULL AND e.slug = ${slug} AND e.parent_id IS NULL)
        OR (e.slug = ${sub} AND p.slug = ${slug}
            AND p.published_at IS NOT NULL))
      AND e.published_at IS NOT NULL`);
  if (!row) return null;
  const window = rsvpWindow(
    {
      kind: row.kind,
      parentId: row.parent_id === null ? null : Number(row.parent_id),
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      rsvpsOpenAt: row.rsvps_open_at,
      rsvpsCloseAt: row.rsvps_close_at,
    },
    new Date(),
  );
  // A sub-RSVP wears its program's design and logo, as on its page.
  const programTheme = parseTheme(row.parent_theme);
  // ...but its own description, not the program's pitch.
  const theme = row.parent_slug
    ? { ...programTheme, slackBlurb: null }
    : parseTheme(row.theme);
  const brand = row.parent_slug
    ? {
        kind: row.parent_kind!,
        slug: row.parent_slug,
        key: row.parent_logo_key,
      }
    : { kind: row.kind, slug: row.slug, key: row.logo_key };
  return {
    description: row.description,
    theme,
    logoUrl: logoUrl({ ...brand, logoKey: brand.key }, root),
    // Same fields as eventMetadata, so Slack and the page share one image.
    imageUrl: eventPreviewUrl(
      {
        slug: row.slug,
        parentSlug: row.parent_slug,
        title: row.title,
        orgName: row.org_name,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        timezone: row.timezone,
        cancelled: row.cancelled,
        theme,
        logoKey: row.logo_key,
        parentTitle: row.parent_title,
        parentLogoKey: row.parent_logo_key,
      },
      root,
    ),
    id: Number(row.id),
    title: row.title,
    orgName: row.org_name,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    locationDisplay: row.location_display,
    capacity: row.capacity,
    confirmed: row.confirmed,
    cancelled: row.cancelled,
    ended: window === "closed",
    opensAt: window === "soon" ? row.rsvps_open_at : null,
  };
}

// Composer previews have no real message yet, so Slack wants unfurl_id+source;
// posted messages can use either form.
function unfurlTarget(event: LinkSharedEvent): Record<string, string> | null {
  if (event.unfurl_id && event.source) {
    return { unfurl_id: event.unfurl_id, source: event.source };
  }
  if (event.channel && event.message_ts) {
    return { channel: event.channel, ts: event.message_ts };
  }
  return null;
}

function withoutImages(
  unfurls: Record<string, UnfurlPayload>,
): Record<string, UnfurlPayload> {
  return Object.fromEntries(
    Object.entries(unfurls).map(([url, { blocks }]) => [
      url,
      {
        blocks: blocks
          .filter((block) => block.type !== "image")
          .map((block) =>
            block.type === "section"
              ? { ...block, accessory: undefined }
              : block,
          ),
      },
    ]),
  );
}

export async function unfurlLinks(
  event: LinkSharedEvent,
  chatUnfurl: ChatUnfurl = realChatUnfurl,
  root: string = rootDomain(),
): Promise<number> {
  const target = unfurlTarget(event);
  if (!target) return 0;

  const urls = [
    ...new Set(
      (event.links ?? [])
        .map((link) => link.url)
        .filter((url): url is string => typeof url === "string"),
    ),
  ].slice(0, MAX_LINKS);

  const unfurls: Record<string, UnfurlPayload> = {};
  const cache = new Map<string, UnfurlEvent | null>();
  for (const url of urls) {
    const key = parseEventLink(url, root);
    if (!key) continue;
    if (!cache.has(key)) cache.set(key, await loadUnfurlEvent(key, root));
    const found = cache.get(key);
    if (found) unfurls[url] = buildUnfurl(found, url);
  }

  const count = Object.keys(unfurls).length;
  if (count === 0) return 0;
  try {
    await chatUnfurl({ ...target, unfurls });
  } catch (error) {
    // Slack can refuse the whole call when it can't fetch an image (logo
    // storage down, a slow first render), so try once more without them.
    if (!(error instanceof SlackError)) throw error;
    await chatUnfurl({ ...target, unfurls: withoutImages(unfurls) });
  }
  return count;
}

export function parseEventId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value)) return null;
  return Number(value);
}

export type SlackRsvpDeps = {
  slackApi: (method: string, body: Record<string, unknown>) => Promise<unknown>;
  fetchProfile: typeof fetchSlackProfile;
  checkEligibility: typeof checkEligibility;
};

const REAL_RSVP: SlackRsvpDeps = {
  slackApi,
  fetchProfile: fetchSlackProfile,
  checkEligibility,
};

type SlackRsvpResult =
  | { text: string }
  | {
      eventId: number;
      title: string;
      questions: Question[];
      errors: Record<string, string>;
    };

// No account needed: Slack's signature already proves who clicked.
async function attemptRsvp(
  slackUserId: string,
  eventValue: unknown,
  answers: Record<string, string>,
  root: string,
  deps: SlackRsvpDeps,
): Promise<SlackRsvpResult> {
  const eventId = parseEventId(eventValue);
  const event =
    eventId === null
      ? undefined
      : await q().maybe<{
          slug: string;
          title: string;
          questions: unknown;
          requires_verification: boolean;
          parent_slug: string | null;
        }>(sql`
          SELECT e.slug, e.title, e.questions, e.requires_verification,
                 p.slug AS parent_slug
          FROM events e
          LEFT JOIN events p ON p.id = e.parent_id
          WHERE e.id = ${eventId}`);
  if (eventId === null || !event) {
    return {
      text: "Sorry, we couldn't find that event. It may have been deleted.",
    };
  }
  // "my-ysws", or "my-ysws/kickoff" for a sub-RSVP.
  const path = event.parent_slug
    ? `${event.parent_slug}/${event.slug}`
    : event.slug;

  const user = await q().maybe<{
    id: string;
    email: string | null;
    ysws_eligible: boolean | null;
  }>(sql`
    SELECT id, email, ysws_eligible FROM users WHERE slack_id = ${slackUserId}
    ORDER BY last_login_at DESC NULLS LAST, id DESC
    LIMIT 1`);
  const userId = user
    ? Number(user.id)
    : await createSlackOnlyUser(slackUserId, deps.fetchProfile);
  const hasEmail = Boolean(user?.email);

  if (!(await hit(`rsvp:user:${userId}`, 10, 60)).allowed) {
    return { text: RATE_LIMIT_MESSAGE };
  }

  // A sign-in normally stores this; someone who never signed in is looked up
  // by Slack ID instead.
  if (event.requires_verification && !hasEmail && !user?.ysws_eligible) {
    try {
      const eligible =
        (await deps.checkEligibility(slackUserId)) === "eligible";
      await q().exec(sql`
        UPDATE users SET ysws_eligible = ${eligible} WHERE id = ${userId}`);
    } catch {
      return {
        text: "We couldn't reach Hack Club Auth to check you're verified. Try again in a minute.",
      };
    }
  }

  const result = await createRsvp(eventId, userId, answers);
  if ("error" in result) {
    return result.error === "invalid_answers"
      ? {
          eventId,
          title: event.title,
          questions: parseQuestions(event.questions),
          errors: result.fieldErrors,
        }
      : { text: RSVP_ERROR_MESSAGES[result.error] };
  }
  const link = `*<https://${root}/${path}|${escapeSlack(event.title)}>*`;
  if (result.status === "waitlisted") {
    return {
      text: `You're on the waitlist for ${link}. We'll let you know if a spot opens up.`,
    };
  }
  return {
    text: `You're going to ${link}! ${hasEmail ? "Check your email for the details." : "We'll DM you the details."}`,
  };
}

// Returns the reply, or null when the event's questions opened as a form.
export async function rsvpFromSlack(
  slackUserId: string,
  eventValue: unknown,
  triggerId: string | undefined,
  root: string = rootDomain(),
  deps: SlackRsvpDeps = REAL_RSVP,
): Promise<string | null> {
  const result = await attemptRsvp(slackUserId, eventValue, {}, root, deps);
  if ("text" in result) return result.text;
  if (!triggerId) return RSVP_ERROR_MESSAGES.invalid_answers;
  try {
    await deps.slackApi("views.open", {
      trigger_id: triggerId,
      view: rsvpView(result.eventId, result.title, result.questions),
    });
    return null;
  } catch (error) {
    // Most likely the trigger_id ran out: it lasts 3 seconds.
    if (!(error instanceof SlackError)) throw error;
    console.error("slack rsvp form failed:", error.message);
    return "Couldn't open the event's questions. Press RSVP again.";
  }
}

// private_metadata is untrusted like a button value; createRsvp re-checks
// everything about the event.
export async function submitRsvpView(
  slackUserId: string,
  view: { private_metadata?: unknown; state?: unknown },
  root: string = rootDomain(),
  deps: SlackRsvpDeps = REAL_RSVP,
): Promise<{ errors: Record<string, string> } | { view: unknown }> {
  const answers = readAnswers(view.state);
  const result = await attemptRsvp(
    slackUserId,
    view.private_metadata,
    answers,
    root,
    deps,
  );
  if ("text" in result) return { view: rsvpDoneView(result.text) };
  // Slack can only show an error under a question the form has.
  return Object.keys(result.errors).every((id) => Object.hasOwn(answers, id))
    ? { errors: result.errors }
    : {
        view: rsvpDoneView(
          "The event's questions just changed. Press RSVP again.",
        ),
      };
}

export type InteractionPayload = {
  response_url?: string;
  user: { id: string };
  channel?: { id?: string };
};

export type ReplyDeps = {
  fetch: typeof fetch;
  slackApi: (method: string, body: Record<string, unknown>) => Promise<unknown>;
};

const REAL_REPLY: ReplyDeps = { fetch, slackApi };

// Only Slack's own webhook host, so a forged response_url can't make us POST
// elsewhere even if a signed payload were somehow tampered with.
function isSlackResponseUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "hooks.slack.com";
  } catch {
    return false;
  }
}

export async function replyEphemeral(
  payload: InteractionPayload,
  text: string,
  deps: ReplyDeps = REAL_REPLY,
): Promise<void> {
  if (isSlackResponseUrl(payload.response_url)) {
    await deps.fetch(payload.response_url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        text,
        response_type: "ephemeral",
        replace_original: false,
      }),
      signal: AbortSignal.timeout(10000),
    });
    return;
  }
  if (!payload.channel?.id) return;
  await deps.slackApi("chat.postEphemeral", {
    channel: payload.channel.id,
    user: payload.user.id,
    text,
  });
}

import { cache, Suspense } from "react";
import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getVisitor } from "@/lib/auth";
import { rootDomain } from "@/lib/domain";
import {
  canManageEvent,
  getEventBySlug,
  listSubRsvps,
  type EventSummary,
} from "@/lib/events";
import { eventCountdown, formatEventWhen } from "@/lib/format";
import { eventPreviewUrl } from "@/lib/link-preview";
import { answersToForm } from "@/lib/questions";
import { hit, ipKey } from "@/lib/ratelimit";
import { withoutBold } from "@/lib/rich-text";
import { rsvpButtonState } from "@/lib/rsvp-state";
import { eventEnded, rsvpWindow } from "@/lib/rsvp-window";
import { getMyStatuses, getRsvpSummary } from "@/lib/rsvps";
import {
  eventKey,
  eventUrl,
  fontUrl,
  logoUrl,
  subRsvpUrl,
  validateSlug,
} from "@/lib/slug";
import { themeCss } from "@/lib/theme";
import { fontFamily } from "@/lib/theme-fonts";
import {
  isBot,
  parseRef,
  recordView,
  refQuery,
  viewDay,
  visitorKey,
} from "@/lib/views";
import { Description } from "./Description";
import { ExternalLink } from "./ExternalLink";
import { OnlineFact } from "./OnlineFact";
import styles from "./page.module.css";
import { RsvpAction } from "./RsvpAction";

// The page for /e/[slug] and, with sub, for the sub-RSVP at /e/[slug]/[sub].

// parent is the program a sub-RSVP sits under, null for a top-level event.
const loadEvent = cache(async (slug: string, sub: string | null) => {
  if (!validateSlug(slug).ok) return null;
  if (sub !== null && !validateSlug(sub, true).ok) return null;
  const [event, parent] = await Promise.all([
    getEventBySlug(slug, sub),
    sub === null ? null : getEventBySlug(slug),
  ]);
  // A sub-RSVP is public only once its program is.
  const published = !!event?.published && (parent?.published ?? true);
  // A draft is a 404 to everyone but its organizers, who get a preview. No
  // event at all takes the same steps, or how the page loads would tell.
  if (!published) {
    const user = await getVisitor();
    if (!user || !(await canManageEvent(user.id, event?.id ?? 0))) return null;
  }
  if (!event) return null;
  return {
    event,
    parent,
    published,
    url: eventUrl(event, rootDomain()),
  };
});

export async function eventMetadata(
  slug: string,
  sub: string | null = null,
): Promise<Metadata> {
  const loaded = await loadEvent(slug, sub);
  if (!loaded) return { title: "Event not found" };
  const { event, parent, published, url } = loaded;
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  const description =
    withoutBold(event.description ?? "").slice(0, 200) ||
    `${event.orgName} · ${when}`;
  // A draft's title must not leak through its preview image.
  // A sub-RSVP wears its program's design, so its card does too.
  const image = published
    ? eventPreviewUrl({ ...event, theme: (parent ?? event).theme })
    : null;
  return {
    title: `${event.title} · ${rootDomain()}`,
    description,
    alternates: { canonical: url },
    robots: published ? undefined : { index: false, follow: false },
    openGraph: {
      title: event.title,
      description,
      url,
      type: "website",
      ...(image && {
        images: [{ url: image, width: 1200, height: 630, alt: event.title }],
      }),
    },
    ...(image && {
      twitter: {
        card: "summary_large_image",
        title: event.title,
        description,
        images: [image],
      },
    }),
  };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadEvent>>>;
type SearchParams = PageProps<"/e/[slug]">["searchParams"];

async function RsvpSection({
  slug,
  sub,
  loaded: { event, parent, url },
  hasSubs,
  source,
}: {
  slug: string;
  sub: string | null;
  loaded: Loaded;
  hasSubs: boolean;
  source: string | null;
}) {
  const user = await getVisitor();
  const summary = await getRsvpSummary(event.id, user?.id ?? null);
  // Same rule createRsvp enforces: confirmed for the program, not waitlisted.
  const needsParent =
    !!parent?.subsRequireParent &&
    !!user &&
    (await getRsvpSummary(parent.id, user.id)).myStatus !== "confirmed";
  const now = new Date();
  const state = rsvpButtonState({
    cancelled: event.cancelled,
    kind: event.kind,
    parentId: event.parentId,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    rsvpsOpenAt: event.rsvpsOpenAt,
    rsvpsCloseAt: event.rsvpsCloseAt,
    capacity: event.capacity,
    confirmedCount: summary.confirmedCount,
    myStatus: summary.myStatus,
    signedIn: user !== null,
    needsParent,
    now,
  });
  // Same rule updateAnswers enforces.
  const canEdit =
    event.questions.length > 0 && rsvpWindow(event, now) !== "closed";
  // A sub-RSVP wears its program's design.
  const { theme } = parent ?? event;
  return (
    <RsvpAction
      slug={slug}
      sub={sub}
      parent={
        parent && {
          title: parent.title,
          url: eventUrl(parent, rootDomain()) + refQuery(source),
        }
      }
      state={state}
      opens={
        state === "soon"
          ? formatEventWhen(event.rsvpsOpenAt, null, event.timezone).replace(
              " · ",
              " at ",
            )
          : null
      }
      ended={eventEnded(event, now)}
      leavingEndsSubs={hasSubs && event.subsRequireParent}
      capacity={event.capacity}
      confirmedCount={summary.confirmedCount}
      waitlistedCount={summary.waitlistedCount}
      buttonLabel={theme.buttonLabel}
      showCount={theme.showCount}
      countdown={theme.showCountdown ? eventCountdown(event, now) : null}
      verifiedOnly={event.requiresVerification}
      muted={summary.muted}
      reachable={!!user?.slackId}
      questions={event.questions}
      savedAnswers={
        canEdit && summary.myAnswers
          ? answersToForm(event.questions, summary.myAnswers)
          : null
      }
      title={event.title}
      url={url}
      calendarUrl={event.startsAt && `${url}/calendar.ics`}
      source={source}
    />
  );
}

// Counts this visit for the organizer's dashboard. Renders nothing, and sits
// in its own Suspense so the page never waits for it.
async function TrackView({
  eventId,
  source,
}: {
  eventId: number;
  source: string | null;
}) {
  const head = await headers();
  const userAgent = head.get("user-agent");
  const secret = process.env.SESSION_SECRET;
  // A browser fetching the page ahead of a click hasn't shown it to anyone.
  const prefetch = (head.get("sec-purpose") ?? "").includes("prefetch");
  if (!secret || !userAgent || isBot(userAgent) || prefetch) return null;
  try {
    // Organizers checking their own page aren't the audience.
    const user = await getVisitor();
    if (user && (await canManageEvent(user.id, eventId))) return null;
    const day = viewDay(new Date());
    // Only Cloudflare's header: the tunnel is the one way in. See clientIp.
    const ip = ipKey(head.get("cf-connecting-ip") ?? "unknown");
    // A made-up browser name counts as a new visitor, so only so many from one
    // address: enough for a school, and never stored as the address itself.
    const address = visitorKey(ip, "", day, secret);
    if (!(await hit(`view:${eventId}:${address}`, 500, 86400)).allowed)
      return null;
    const visitor = visitorKey(ip, userAgent, day, secret);
    await recordView(eventId, day, visitor, source);
  } catch (error) {
    // A missed count must never break the page.
    console.error(
      "view count failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  return null;
}

// The line under a sub-RSVP's name in its program's list.
function subLine(item: EventSummary, showCount: boolean): string {
  if (item.cancelled) return "Cancelled";
  const when = formatEventWhen(item.startsAt, item.endsAt, item.timezone);
  if (!showCount || item.capacity === null) return when;
  const left = item.capacity - item.confirmedCount;
  return `${when} · ${left > 0 ? `${left} left` : "Full, waitlist open"}`;
}

// One query for the whole list, however many rows ask.
const loadMyStatuses = cache(async (ids: string) => {
  const user = await getVisitor();
  return user ? getMyStatuses(ids.split(",").map(Number), user.id) : null;
});

// Added to a sub-RSVP's line when the visitor already joined it. Rendered
// on its own so the list doesn't wait to learn who is looking.
async function Joined({ ids, id }: { ids: string; id: number }) {
  const status = (await loadMyStatuses(ids))?.get(id);
  if (!status) return null;
  return status === "confirmed"
    ? " · You're going"
    : " · You're on the waitlist";
}

export async function EventView({
  slug,
  sub = null,
  searchParams,
}: {
  slug: string;
  sub?: string | null;
  searchParams: SearchParams;
}) {
  const loaded = await loadEvent(slug, sub);
  if (!loaded) notFound();
  const { event, parent, published } = loaded;
  const source = parseRef((await searchParams).ref);

  // A sub-RSVP wears its program's design, logo and font.
  const look = parent ?? event;
  const { theme } = look;
  const logo = logoUrl(look, rootDomain());
  // The uploaded font is only downloaded when the theme uses it.
  const usesCustomFont =
    theme.font === "custom" || theme.titleFont === "custom";
  const customFont = usesCustomFont ? fontUrl(look, rootDomain()) : null;
  // Only a program has sub-RSVPs. Drafts among them stay in the dashboard.
  const subs =
    parent || event.kind !== "ysws"
      ? []
      : (await listSubRsvps(event.id)).filter((item) => item.published);
  const subIds = subs.map((item) => item.id).join(",");
  const [date, ...rest] = formatEventWhen(
    event.startsAt,
    event.endsAt,
    event.timezone,
  ).split(" · ");
  const time = rest.join(" · ");
  const where = event.locationDisplay || event.onlineUrl;

  return (
    <div
      className={styles.shell}
      data-layout={theme.layout}
      data-backdrop={theme.backdrop}
      data-button={theme.button}
      data-panel={theme.panel}
      data-solo={event.cancelled || undefined}
      style={
        {
          fontFamily: fontFamily(theme.font),
          "--title-font": theme.titleFont
            ? fontFamily(theme.titleFont)
            : "inherit",
        } as CSSProperties
      }
    >
      <style>{themeCss(theme, customFont)}</style>
      {published && (
        <Suspense fallback={null}>
          <TrackView eventId={event.id} source={source} />
        </Suspense>
      )}
      {!published && (
        <p className={styles.draft} role="status">
          <strong>Draft.</strong> Only organizers can see this.{" "}
          <a
            href={`https://${rootDomain()}/dashboard/events/${
              parent && event.published ? parent.slug : eventKey(event)
            }`}
          >
            {parent && event.published
              ? `Goes public with ${parent.title}.`
              : "Publish it"}
          </a>
        </p>
      )}
      <main className={styles.page}>
        <header className={styles.head}>
          {logo && (
            // Decorative: the title right below names the event.
            <Image
              className={styles.logo}
              src={logo}
              alt=""
              width={56}
              height={56}
              unoptimized
            />
          )}
          <h1 className={styles.title}>{event.title}</h1>
          {event.cancelled && (
            <p className={styles.cancelled} role="status">
              This event was cancelled.
            </p>
          )}
        </header>

        <dl className={styles.facts}>
          {parent && (
            <div>
              <dt>Part of</dt>
              <dd>
                <span className={styles.factMain}>
                  <a href={eventUrl(parent, rootDomain()) + refQuery(source)}>
                    {parent.title}
                  </a>
                </span>
              </dd>
            </div>
          )}
          <div>
            <dt>When</dt>
            <dd>
              <span className={styles.factMain}>{date}</span>
              {time && <span className={styles.factSub}>{time}</span>}
            </dd>
          </div>
          {where && (
            <div>
              <dt>Where</dt>
              <dd>
                {event.locationDisplay && (
                  <span className={styles.factMain}>
                    {event.locationDisplay}
                  </span>
                )}
                {event.onlineUrl && (
                  <Suspense
                    fallback={
                      !event.locationDisplay && (
                        <span className={styles.factMain}>Online</span>
                      )
                    }
                  >
                    <OnlineFact event={event} />
                  </Suspense>
                )}
              </dd>
            </div>
          )}
          {event.website && (
            <div>
              <dt>Website</dt>
              <dd>
                <span className={styles.factMain}>
                  <ExternalLink href={event.website} />
                </span>
              </dd>
            </div>
          )}
          {theme.showHost && (
            <div>
              <dt>Hosted by</dt>
              <dd>
                <span className={styles.factMain}>{event.orgName}</span>
              </dd>
            </div>
          )}
        </dl>

        {!event.cancelled && (
          <aside className={styles.panel} aria-label="RSVP">
            <Suspense fallback={<div className={styles.panelFallback} />}>
              <RsvpSection
                slug={slug}
                sub={sub}
                loaded={loaded}
                hasSubs={subs.length > 0}
                source={source}
              />
            </Suspense>
          </aside>
        )}

        {(event.description || subs.length > 0) && (
          <div className={styles.about}>
            {event.description && (
              <section aria-labelledby="about-heading">
                <h2 id="about-heading" className="sr-only">
                  About
                </h2>
                <Description text={event.description} />
              </section>
            )}
            {subs.length > 0 && (
              <section aria-labelledby="subs-heading">
                <h2 id="subs-heading" className={styles.subsTitle}>
                  Events
                </h2>
                <ul className={styles.subs}>
                  {subs.map((item) => (
                    <li key={item.id}>
                      <a
                        href={
                          subRsvpUrl(event, item, rootDomain()) +
                          refQuery(source)
                        }
                      >
                        <span className={styles.factMain}>{item.title}</span>
                        <span className={styles.factSub}>
                          {subLine(item, theme.showCount)}
                          {!item.cancelled && (
                            <Suspense fallback={null}>
                              <Joined ids={subIds} id={item.id} />
                            </Suspense>
                          )}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </main>
      <footer className={styles.footer}>{rootDomain()}</footer>
    </div>
  );
}

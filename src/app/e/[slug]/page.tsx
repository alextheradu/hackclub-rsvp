import { cache, Suspense } from "react";
import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { rootDomain } from "@/lib/domain";
import { canManageEvent, getEventBySlug } from "@/lib/events";
import { eventCountdown, formatEventWhen } from "@/lib/format";
import { rsvpButtonState } from "@/lib/rsvp-state";
import { getRsvpSummary } from "@/lib/rsvps";
import { eventUrl, fontUrl, logoUrl, validateSlug } from "@/lib/slug";
import { themeCss } from "@/lib/theme";
import { fontFamily } from "@/lib/theme-fonts";
import styles from "./page.module.css";
import { RsvpAction } from "./RsvpAction";
import { ShareButton } from "./ShareButton";

export const instant = false;

const loadEvent = cache(async (slug: string) => {
  if (!validateSlug(slug).ok) return null;
  const event = await getEventBySlug(slug);
  if (!event || event.published) return event;
  // A draft is a 404 to everyone but its organizers, who get a preview.
  const user = await getCurrentUser();
  return user && (await canManageEvent(user.id, event.id)) ? event : null;
});

export async function generateMetadata({
  params,
}: PageProps<"/e/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const event = await loadEvent(slug);
  if (!event) return { title: "Event not found" };
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone);
  const description =
    event.description?.slice(0, 200) || `${event.orgName} · ${when}`;
  return {
    title: `${event.title} · ${rootDomain()}`,
    description,
    alternates: { canonical: eventUrl(event, rootDomain()) },
    robots: event.published ? undefined : { index: false, follow: false },
    openGraph: {
      title: event.title,
      description,
      url: eventUrl(event, rootDomain()),
      type: "website",
    },
  };
}

type LoadedEvent = NonNullable<Awaited<ReturnType<typeof loadEvent>>>;

async function RsvpSection({
  event,
  slug,
}: {
  event: LoadedEvent;
  slug: string;
}) {
  const user = await getCurrentUser();
  const summary = await getRsvpSummary(event.id, user?.id ?? null);
  const now = new Date();
  const state = rsvpButtonState({
    cancelled: event.cancelled,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    capacity: event.capacity,
    confirmedCount: summary.confirmedCount,
    myStatus: summary.myStatus,
    signedIn: user !== null,
    now,
  });
  return (
    <RsvpAction
      slug={slug}
      state={state}
      capacity={event.capacity}
      confirmedCount={summary.confirmedCount}
      waitlistedCount={summary.waitlistedCount}
      buttonLabel={event.theme.buttonLabel}
      showCount={event.theme.showCount}
      countdown={
        event.theme.showCountdown
          ? eventCountdown(event.startsAt, event.endsAt, now)
          : null
      }
      verifiedOnly={event.requiresVerification}
      muted={summary.muted}
      questions={event.questions}
    />
  );
}

function ExternalLink({ href }: { href: string }) {
  return (
    <a href={href} rel="noopener noreferrer nofollow" target="_blank">
      {new URL(href).host.replace(/^www\./, "")}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

export default async function EventPage({ params }: PageProps<"/e/[slug]">) {
  const { slug } = await params;
  const event = await loadEvent(slug);
  if (!event) notFound();

  const { theme } = event;
  const url = eventUrl(event, rootDomain());
  const logo = logoUrl(event, rootDomain());
  // The uploaded font is only downloaded when the theme uses it.
  const usesCustomFont =
    theme.font === "custom" || theme.titleFont === "custom";
  const customFont = usesCustomFont ? fontUrl(event, rootDomain()) : null;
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
      {!event.published && (
        <p className={styles.draft} role="status">
          <strong>Draft.</strong> Only organizers can see this page.{" "}
          <a href={`https://${rootDomain()}/dashboard/events/${event.slug}`}>
            Publish it from the dashboard.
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

        {!event.cancelled && (
          <aside className={styles.panel} aria-label="RSVP">
            <Suspense fallback={<div className={styles.panelFallback} />}>
              <RsvpSection event={event} slug={slug} />
            </Suspense>
            <div className={styles.panelFoot}>
              {event.startsAt && (
                <a className={styles.link} href={`${url}/calendar.ics`}>
                  Add to calendar
                </a>
              )}
              <ShareButton url={url} title={event.title} />
            </div>
          </aside>
        )}

        <dl className={styles.facts}>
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
                  <span
                    className={
                      event.locationDisplay ? styles.factSub : styles.factMain
                    }
                  >
                    <ExternalLink href={event.onlineUrl} />
                  </span>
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

        {event.description && (
          <section className={styles.about} aria-labelledby="about-heading">
            <h2 id="about-heading" className="sr-only">
              About
            </h2>
            <p className={styles.description}>{event.description}</p>
          </section>
        )}
      </main>
      <footer className={styles.footer}>{rootDomain()}</footer>
    </div>
  );
}

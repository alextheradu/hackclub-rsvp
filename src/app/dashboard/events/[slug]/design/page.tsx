import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { eventCountdown, formatEventWhen } from "@/lib/format";
import { FONT_MAX_BYTES, LOGO_MAX_BYTES } from "@/lib/logo";
import { r2FromEnv } from "@/lib/r2";
import { eventUrl } from "@/lib/slug";
import { DesignForm } from "../_components/DesignForm";
import { getEventCounts, getManagedEvent } from "../data";
import styles from "../design.module.css";

type Props = PageProps<"/dashboard/events/[slug]/design">;

export const metadata: Metadata = { title: "Design" };

async function Design({ params }: Pick<Props, "params">) {
  const { slug } = await params;
  const { event } = await getManagedEvent(slug);
  // A sub-RSVP wears its program's design and has none of its own.
  if (event.parentSlug) notFound();
  const [date, ...rest] = formatEventWhen(
    event.startsAt,
    event.endsAt,
    event.timezone,
  ).split(" · ");
  const online = event.onlineUrl
    ? `${event.locationDisplay ? "Online link" : "Link"} shows once you're going`
    : null;
  const counts = await getEventCounts(event.id);
  // A key is <folder>/<event id>/<file>; the file routes take <file>.
  const file = (segment: string, key: string | null) =>
    key ? `/e/${event.slug}/${segment}/${key.split("/").pop()}` : null;

  return (
    <DesignForm
      slug={event.slug}
      initial={event.theme}
      url={eventUrl(event)}
      uploads={{
        enabled: r2FromEnv() !== null,
        logo: { src: file("logo", event.logoKey), maxBytes: LOGO_MAX_BYTES },
        font: { src: file("font", event.fontKey), maxBytes: FONT_MAX_BYTES },
      }}
      preview={{
        title: event.title,
        orgName: event.orgName,
        facts: [
          { label: "When", main: date, sub: rest.join(" · ") || null },
          ...(event.locationDisplay || online
            ? [
                {
                  label: "Where",
                  main: event.locationDisplay ?? "Online",
                  sub: online,
                },
              ]
            : []),
          ...(event.website
            ? [
                {
                  label: "Website",
                  main: `${new URL(event.website).hostname} ↗`,
                  sub: null,
                },
              ]
            : []),
        ],
        description: event.description,
        countdown: eventCountdown(event, new Date()),
        capacity: event.capacity,
        confirmedCount: counts.confirmedCount,
        waitlistedCount: counts.waitlistedCount,
        verifiedOnly: event.requiresVerification,
        hasDate: event.startsAt !== null,
      }}
    />
  );
}

export default function DesignPage({ params }: Props) {
  return (
    <Suspense fallback={<div className={styles.skeleton} aria-busy="true" />}>
      <Design params={params} />
    </Suspense>
  );
}

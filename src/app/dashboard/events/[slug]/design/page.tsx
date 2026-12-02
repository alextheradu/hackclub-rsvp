import type { Metadata } from "next";
import { Suspense } from "react";
import { formatEventWhen } from "@/lib/format";
import { eventUrl } from "@/lib/slug";
import { DesignForm } from "../_components/DesignForm";
import { getManagedEvent } from "../data";
import styles from "../design.module.css";

type Props = PageProps<"/dashboard/events/[slug]/design">;

export const metadata: Metadata = { title: "Design" };

async function Design({ params }: Pick<Props, "params">) {
  const { slug } = await params;
  const { event } = await getManagedEvent(slug);
  const [date, ...rest] = formatEventWhen(
    event.startsAt,
    event.endsAt,
    event.timezone,
  ).split(" · ");
  const time = rest.join(" · ");

  return (
    <DesignForm
      slug={event.slug}
      initial={event.theme}
      url={eventUrl(event)}
      preview={{
        title: event.title,
        orgName: event.orgName,
        kind: event.kind === "irl" ? "In person" : "Online program",
        date,
        time: time || null,
        capacity: event.capacity,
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

import { Suspense } from "react";
import { toLocalDateTime } from "@/lib/datetime";
import { listSubRsvps } from "@/lib/events";
import { getFeedbackSummary } from "@/lib/feedback";
import { getRecentRsvps, getRsvpDays } from "@/lib/roster";
import { buildTimeline } from "@/lib/rsvp-timeline";
import { OverviewSkeleton, OverviewView } from "./_components/OverviewView";
import { getEventCounts, getManagedEvent } from "./data";

type Props = PageProps<"/dashboard/events/[slug]">;

async function Overview({ params }: Pick<Props, "params">) {
  const { slug } = await params;
  const { user, event } = await getManagedEvent(slug);
  // Only a top-level YSWS has events under it.
  const isProgram = event.kind === "ysws" && event.parentId === null;
  const [counts, recent, days, feedback, subs] = await Promise.all([
    getEventCounts(event.id),
    getRecentRsvps(user.id, event.id, 5),
    getRsvpDays(user.id, event.id),
    getFeedbackSummary(event.id),
    isProgram ? listSubRsvps(event.id) : null,
  ]);

  const now = new Date();
  const today = toLocalDateTime(now, event.timezone).slice(0, 10);
  const lastDay = toLocalDateTime(
    event.endsAt ?? event.startsAt ?? now,
    event.timezone,
  ).slice(0, 10);
  const timeline =
    days.length > 0
      ? buildTimeline(days, days[0].day, today < lastDay ? today : lastDay)
      : [];

  return (
    <OverviewView
      event={event}
      counts={counts}
      recent={recent}
      timeline={timeline}
      feedback={feedback}
      subs={subs}
      now={now}
    />
  );
}

export default function OverviewPage({ params }: Props) {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <Overview params={params} />
    </Suspense>
  );
}

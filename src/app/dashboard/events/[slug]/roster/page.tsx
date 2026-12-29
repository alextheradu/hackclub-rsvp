import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { isAdmin } from "@/lib/admin";
import { getAnswerCounts, getRoster, getRosterCounts } from "@/lib/roster";
import { parseRosterFilter } from "@/lib/roster-filter";
import { eventEnded } from "@/lib/rsvp-window";
import { RosterSkeleton, RosterView } from "../_components/RosterView";
import { getEventCounts, getManagedEvent } from "../data";

type Props = PageProps<"/dashboard/events/[slug]/roster">;

export const metadata: Metadata = { title: "Guests" };

async function Roster({
  params,
  searchParams,
}: Pick<Props, "params" | "searchParams">) {
  const { slug } = await params;
  const filter = parseRosterFilter(await searchParams);
  const { user, event } = await getManagedEvent(slug);

  const [roster, counts, totals, answers] = await Promise.all([
    getRoster(user.id, event.id, filter),
    getRosterCounts(user.id, event.id, filter.q),
    getEventCounts(event.id),
    getAnswerCounts(user.id, event.id, event.questions),
  ]);
  if (!roster || !counts) notFound();

  return (
    <RosterView
      event={event}
      filter={filter}
      roster={roster}
      counts={counts}
      recipients={
        event.cancelled
          ? null
          : {
              confirmed: totals.confirmedCount,
              waitlisted: totals.waitlistedCount,
              answers,
            }
      }
      canChange={!event.cancelled && !eventEnded(event, new Date())}
      canDelete={isAdmin(user)}
    />
  );
}

export default function RosterPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<RosterSkeleton />}>
      <Roster params={params} searchParams={searchParams} />
    </Suspense>
  );
}

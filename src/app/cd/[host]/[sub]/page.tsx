import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eventMetadata, EventView } from "@/app/e/[slug]/EventView";
import { cachedActiveHost } from "@/lib/host-cache";

// A sub-RSVP on its program's custom domain, e.g. rsvp.theirysws.org/kickoff.
// Like ../page.tsx, only src/proxy.ts sends requests here.

export const instant = false;

type Props = PageProps<"/cd/[host]/[sub]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { host, sub } = await params;
  const found = await cachedActiveHost(host);
  if (!found) return { title: "Event not found" };
  return eventMetadata(found.slug, sub);
}

export default async function CustomDomainSubRsvpPage({
  params,
  searchParams,
}: Props) {
  const { host, sub } = await params;
  const found = await cachedActiveHost(host);
  if (!found) notFound();
  return <EventView slug={found.slug} sub={sub} searchParams={searchParams} />;
}

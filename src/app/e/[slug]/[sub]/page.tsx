import type { Metadata } from "next";
import { eventMetadata, EventView } from "../EventView";

// A sub-RSVP of the program at /e/[slug], e.g. my-ysws.hackclub.rsvp/kickoff.

export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/e/[slug]/[sub]">): Promise<Metadata> {
  const { slug, sub } = await params;
  return eventMetadata(slug, sub);
}

export default async function SubRsvpPage({
  params,
  searchParams,
}: PageProps<"/e/[slug]/[sub]">) {
  const { slug, sub } = await params;
  return <EventView slug={slug} sub={sub} searchParams={searchParams} />;
}

import type { Metadata } from "next";
import { eventMetadata, EventView } from "./EventView";

export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/e/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  return eventMetadata(slug);
}

export default async function EventPage({
  params,
  searchParams,
}: PageProps<"/e/[slug]">) {
  const { slug } = await params;
  return <EventView slug={slug} searchParams={searchParams} />;
}

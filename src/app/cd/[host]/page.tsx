import type { Metadata } from "next";
import { notFound } from "next/navigation";
import EventPage, {
  generateMetadata as eventMetadata,
} from "@/app/e/[slug]/page";
import { cachedActiveHost } from "@/lib/host-cache";

// Internal route for organizers' custom domains. Only src/proxy.ts sends
// requests here, with the request's Host as [host]; a direct visit is
// rewritten to a host that never matches. The page itself is the same one
// served at /e/[slug].

export const instant = false;

async function slugFor(params: Promise<{ host: string }>) {
  const { host } = await params;
  const found = await cachedActiveHost(host);
  return found?.slug ?? null;
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps<"/cd/[host]">): Promise<Metadata> {
  const slug = await slugFor(params);
  if (!slug) return { title: "Event not found" };
  return eventMetadata({ params: Promise.resolve({ slug }), searchParams });
}

export default async function CustomDomainPage({
  params,
  searchParams,
}: PageProps<"/cd/[host]">) {
  const slug = await slugFor(params);
  if (!slug) notFound();
  return (
    <EventPage params={Promise.resolve({ slug })} searchParams={searchParams} />
  );
}

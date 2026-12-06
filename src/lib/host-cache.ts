import { cacheLife } from "next/cache";
import { lookupActiveHost, type ActiveHost } from "@/lib/domains";

// lookupActiveHost with a 60 second memory: every request to a custom domain
// needs this answer, and it rarely changes. An answer older than 30 seconds
// is refreshed in the background, and one older than 60 is never served, so
// a domain that was just activated, removed or expired takes at most a
// minute to follow. "Not found" is cached too, which keeps a host nobody
// added from costing a query per request.
export async function cachedActiveHost(
  host: string,
): Promise<ActiveHost | null> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 30, expire: 60 });
  return lookupActiveHost(host);
}

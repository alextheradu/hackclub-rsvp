import { feedResponse } from "@/lib/api/feed";
import { rootDomain } from "@/lib/domain";

// Every event in the public list in one feed. Public, so no key.
export function GET(request: Request) {
  return feedResponse(request, async () => ({
    title: "RSVPs on hackclub.rsvp",
    description: "People registering for Hack Club events and cancelling.",
    link: `https://${rootDomain()}`,
  }));
}

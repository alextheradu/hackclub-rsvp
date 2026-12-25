import { createEventFromApi, serializeEventSummary } from "@/lib/api/events";
import { authorizeAccount, json } from "@/lib/api/http";
import { listEventsForUser } from "@/lib/events";

// Every event the key's owner organizes, drafts and cancelled ones included.
export async function GET(request: Request) {
  const access = await authorizeAccount(request);
  if (!access.ok) return access.response;
  const events = await listEventsForUser(access.user.id);
  return json({ events: events.map(serializeEventSummary) });
}

// Makes a draft. Nobody else can see it until it is published.
export async function POST(request: Request) {
  const access = await authorizeAccount(request, { write: true });
  if (!access.ok) return access.response;
  return createEventFromApi(request, access.user);
}

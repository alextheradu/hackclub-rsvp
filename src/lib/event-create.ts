import { randomBytes } from "node:crypto";
import {
  eventFormValues,
  parseEventChanges,
  type EventFormValues,
} from "@/lib/event-form";
import {
  canHaveSubRsvps,
  canManageEvent,
  copySetup,
  createEvent,
  createOrg,
  getEventByKey,
  getEventBySlug,
  isEventSlugTaken,
  listOrgsForUser,
  type CreateEventResult,
  type PublicEvent,
} from "@/lib/events";
import { containsProfanity, PROFANITY_MESSAGE } from "@/lib/profanity";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { eventKey, slugify, validateSlug, type EventKind } from "@/lib/slug";

export type CreateFromValuesResult =
  { ok: true; key: string } | { ok: false; error: string; field?: string };

const KINDS: EventKind[] = ["ysws", "irl"];

const EVENT_ERRORS: Record<
  Extract<CreateEventResult, { ok: false }>["reason"],
  string
> = {
  title: "Give the event a title.",
  dates: "The event has to end after it starts.",
  format:
    "The URL name must be 3 to 40 characters: lowercase letters, numbers and hyphens.",
  reserved: "That URL name is reserved. Try another.",
  taken: "That URL name is already taken. Try another.",
  not_member: "You are not a member of that organization.",
  parent:
    "Events can only be added to a YSWS you organize that isn't cancelled.",
};

const ERROR_FIELD: Record<
  Extract<CreateEventResult, { ok: false }>["reason"],
  string
> = {
  title: "title",
  dates: "endsLocal",
  format: "slug",
  reserved: "slug",
  taken: "slug",
  not_member: "org",
  parent: "parent",
};

async function createOrgForUser(
  userId: number,
  name: string,
): Promise<number | null> {
  const base = slugify(name).slice(0, 35);
  const usable = validateSlug(base).ok ? base : "org";
  for (let attempt = 0; attempt < 4; attempt++) {
    const slug =
      attempt === 0 ? usable : `${usable}-${randomBytes(2).toString("hex")}`;
    const result = await createOrg(userId, { name, slug });
    if (result.ok) return result.id;
    if (result.reason !== "taken") return null;
  }
  return null;
}

// The same name with the next free number: hack-night, hack-night-2,
// camp-2026, camp-2027. Empty when the next 20 are all taken.
async function nextFreeSlug(
  slug: string,
  parentId: number | null,
): Promise<string> {
  const [, base, number] = slug.match(/^(.*?)(?:-(\d{1,6}))?$/)!;
  const first = number ? Number(number) + 1 : 2;
  for (let n = first; n < first + 20; n++) {
    // 40 characters is the most a URL name can have.
    const start = base.slice(0, 39 - String(n).length).replace(/-+$/, "");
    const next = `${start}-${n}`;
    if (!(await isEventSlugTaken(next, parentId))) return next;
  }
  return "";
}

// What the new-event form starts with when it duplicates the event with this
// dashboard key, or null when the person doesn't run it. The dates are left
// for them to pick. orgs are the ones they can create in; parentId is the
// program the copy goes in, if any.
export async function copyEventValues(
  userId: number,
  key: string,
  orgs: { id: number }[],
  parentId: number | null = null,
): Promise<EventFormValues | null> {
  const event = await getEventByKey(key);
  if (!event || !(await canManageEvent(userId, event.id))) return null;
  const saved = eventFormValues(event);
  return {
    // Posted back, so createEventFromValues can bring over the rest.
    copy: key,
    kind: event.kind,
    slug: await nextFreeSlug(event.slug, parentId),
    title: saved.title,
    description: saved.description,
    timezone: saved.timezone,
    capacity: saved.capacity,
    website: saved.website,
    locationDisplay: saved.locationDisplay,
    onlineUrl: saved.onlineUrl,
    ...(orgs.some((org) => org.id === event.orgId) && {
      org: String(event.orgId),
    }),
  };
}

// Where "Duplicate" goes. A sub-RSVP's copy lands in the same program, so it's
// null when that program is cancelled or the person doesn't run it.
export async function duplicateHref(
  userId: number,
  event: PublicEvent,
): Promise<string | null> {
  const href = `/dashboard/events/new?copy=${eventKey(event)}`;
  if (!event.parentSlug) return href;
  const program = await getEventBySlug(event.parentSlug);
  return program &&
    canHaveSubRsvps(program) &&
    (await canManageEvent(userId, program.id))
    ? `${href}&parent=${program.slug}`
    : null;
}

// Shared by the dashboard's new-event form and the Slack create form, so both
// run the same checks. key is the dashboard path segment for the new event.
export async function createEventFromValues(
  user: { id: number; name: string | null; email: string },
  values: Record<string, string>,
): Promise<CreateFromValuesResult> {
  const fail = (error: string, field?: string): CreateFromValuesResult => ({
    ok: false,
    error,
    field,
  });
  const get = (name: string) => (values[name] ?? "").trim();

  if (!(await hit(`create-event:user:${user.id}`, 10, 3600)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }

  const kind = get("kind") as EventKind;
  if (!KINDS.includes(kind))
    return fail("Pick what kind of event this is.", "kind");

  const parsed = parseEventChanges(values, kind);
  if (!parsed.ok) return fail(parsed.error, parsed.field);

  // Set when this is a sub-RSVP: the slug of the program it goes under.
  // createEvent checks the program and that the user organizes it.
  const parentSlug = get("parent");
  const parent =
    parentSlug && validateSlug(parentSlug).ok
      ? await getEventBySlug(parentSlug)
      : null;
  // Before the name is checked: whether it's taken shows a program's drafts.
  if (parentSlug && !(parent && (await canManageEvent(user.id, parent.id))))
    return fail(EVENT_ERRORS.parent);

  // Set when this duplicates an event: that event's dashboard key.
  const original = get("copy") ? await getEventByKey(get("copy")) : null;
  if (
    get("copy") &&
    !(original && (await canManageEvent(user.id, original.id)))
  )
    return fail("The event you're duplicating is gone, or you don't run it.");

  const slug = get("slug") || slugify(parsed.changes.title);
  const slugCheck = validateSlug(slug, parent !== null);
  if (!slugCheck.ok) return fail(EVENT_ERRORS[slugCheck.reason], "slug");
  if (containsProfanity(slug)) return fail(PROFANITY_MESSAGE, "slug");
  if (await isEventSlugTaken(slug, parent?.id))
    return fail(EVENT_ERRORS.taken, "slug");

  const orgs = await listOrgsForUser(user.id);
  const orgChoice = get("org");
  let orgId: number;
  if (parent) {
    // A sub-RSVP always belongs to its program's organization.
    orgId = parent.orgId;
  } else if (orgs.length > 0 && orgChoice !== "new") {
    orgId = Number(orgChoice);
    if (!orgs.some((org) => org.id === orgId))
      return fail(EVENT_ERRORS.not_member, "org");
  } else {
    if (get("orgName").length > 80)
      return fail("Keep it to 80 characters.", "orgName");
    const orgName = get("orgName") || (user.name || user.email).slice(0, 80);
    if (containsProfanity(orgName)) return fail(PROFANITY_MESSAGE, "orgName");
    const createdId = await createOrgForUser(user.id, orgName);
    if (createdId === null)
      return fail(
        "Could not create the organization. Try a different name.",
        "orgName",
      );
    orgId = createdId;
  }

  const result = await createEvent(user.id, {
    orgId,
    parentId: parent?.id,
    slug,
    kind,
    ...parsed.changes,
  });
  if (!result.ok)
    return fail(EVENT_ERRORS[result.reason], ERROR_FIELD[result.reason]);
  if (original) await copySetup(user.id, original.id, result.id);

  return {
    ok: true,
    key: eventKey({ slug: result.slug, parentSlug: parent?.slug }),
  };
}

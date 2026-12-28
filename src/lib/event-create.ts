import { randomBytes } from "node:crypto";
import { parseEventChanges } from "@/lib/event-form";
import {
  canManageEvent,
  createEvent,
  createOrg,
  getEventBySlug,
  isEventSlugTaken,
  listOrgsForUser,
  type CreateEventResult,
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

  return {
    ok: true,
    key: eventKey({ slug: result.slug, parentSlug: parent?.slug }),
  };
}

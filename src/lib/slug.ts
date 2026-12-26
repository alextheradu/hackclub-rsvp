export type SlugResult =
  { ok: true } | { ok: false; reason: "format" | "reserved" };

export type EventKind = "ysws" | "irl";

export type SlugStatus = "ok" | "format" | "reserved" | "taken";

const SLUG_FORMAT = /^[a-z0-9-]{3,40}$/;
const RESERVED = new Set([
  "www",
  "origin",
  "domains",
  "events",
  "dev",
  "app",
  "admin",
  "mail",
  "static",
  "api",
  "assets",
  "e",
  "login",
  "logout",
  "dashboard",
  "oauth",
  "docs",
  "feedback",
  "lander",
]);
// A sub-RSVP lives at <parent>/<slug>, so its slug must not be a page that
// already exists under an event, publicly or in the dashboard.
const SUB_RESERVED = new Set([
  "logo",
  "font",
  "auth",
  "roster",
  "settings",
  "design",
  "new",
]);
// sub: the slug is for a sub-RSVP, which shares no names with the site itself.
export function validateSlug(slug: string, sub = false): SlugResult {
  if (!SLUG_FORMAT.test(slug)) {
    return { ok: false, reason: "format" };
  }
  if ((sub ? SUB_RESERVED : RESERVED).has(slug)) {
    return { ok: false, reason: "reserved" };
  }
  return { ok: true };
}

const ROOT_DOMAIN = "hackclub.rsvp";

// The event's public address: its active custom domain when it has one,
// otherwise <root>/<slug>. Callers pass customHost only for a domain that is
// active, so a pending or expired one never ends up in a link.
// A sub-RSVP (parentSlug set) lives under its program instead.
export function eventUrl(event: Addressed, root: string = ROOT_DOMAIN): string {
  if (event.parentSlug) {
    const parent = { slug: event.parentSlug, customHost: event.customHost };
    return subRsvpUrl(parent, event, root);
  }
  if (event.customHost) return `https://${event.customHost}`;
  return `https://${root}/${event.slug}`;
}

// In the dashboard a sub-RSVP is named "<program>.<sub>" in the one [slug]
// segment, so every event page and action there serves it unchanged. A dot
// can't appear in a slug, so the two halves never run together.
export function eventKey(event: {
  slug: string;
  parentSlug?: string | null;
}): string {
  return event.parentSlug ? `${event.parentSlug}.${event.slug}` : event.slug;
}

export function parseEventKey(
  key: string,
): { slug: string; sub: string | null } | null {
  const [slug, sub = null, ...extra] = key.split(".");
  if (extra.length > 0 || !validateSlug(slug).ok) return null;
  if (sub !== null && !validateSlug(sub, true).ok) return null;
  return { slug, sub };
}

// A sub-RSVP's public address: a path under its program's, on the
// program's active custom domain when it has one.
export function subRsvpUrl(
  parent: { slug: string; customHost?: string | null },
  sub: { slug: string },
  root: string = ROOT_DOMAIN,
): string {
  const home = parent.customHost
    ? `https://${parent.customHost}`
    : `https://${root}/${parent.slug}`;
  return `${home}/${sub.slug}`;
}

type Addressed = {
  kind: EventKind;
  slug: string;
  customHost?: string | null;
  // The slug of the program this is a sub-RSVP of, if it is one. customHost
  // is then the program's domain.
  parentSlug?: string | null;
};

// Uploaded files are served under the event's public address. The route
// takes the last part of the storage key (logos/<event id>/<file>).
function assetUrl(
  event: Addressed,
  key: string | null,
  segment: string,
  root: string,
): string | null {
  const file = key?.split("/").pop();
  return file ? `${eventUrl(event, root)}/${segment}/${file}` : null;
}

// Public address of the event's logo image, or null when it has none.
export function logoUrl(
  event: Addressed & { logoKey: string | null },
  root: string = ROOT_DOMAIN,
): string | null {
  return assetUrl(event, event.logoKey, "logo", root);
}

// Public address of the event's uploaded font file, or null.
export function fontUrl(
  event: Addressed & { fontKey: string | null },
  root: string = ROOT_DOMAIN,
): string | null {
  return assetUrl(event, event.fontKey, "font", root);
}

export function unfurlUrl(slug: string): string {
  return `https://${ROOT_DOMAIN}/${slug}`;
}

export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

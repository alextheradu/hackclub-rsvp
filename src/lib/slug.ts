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
export function eventUrl(
  event: { kind: EventKind; slug: string; customHost?: string | null },
  root: string = ROOT_DOMAIN,
): string {
  if (event.customHost) return `https://${event.customHost}`;
  return `https://${root}/${event.slug}`;
}

type Addressed = {
  kind: EventKind;
  slug: string;
  customHost?: string | null;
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

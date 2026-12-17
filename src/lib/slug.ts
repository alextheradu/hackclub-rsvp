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
export function validateSlug(slug: string): SlugResult {
  if (!SLUG_FORMAT.test(slug)) {
    return { ok: false, reason: "format" };
  }
  if (RESERVED.has(slug)) {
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

// Public address of the event's logo image, or null when it has none. The
// image route takes the last part of the key (logos/<event id>/<file>).
export function logoUrl(
  event: {
    kind: EventKind;
    slug: string;
    customHost?: string | null;
    logoKey: string | null;
  },
  root: string = ROOT_DOMAIN,
): string | null {
  const file = event.logoKey?.split("/").pop();
  return file ? `${eventUrl(event, root)}/logo/${file}` : null;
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

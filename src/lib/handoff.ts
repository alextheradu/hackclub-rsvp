import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { safeReturnTo } from "@/lib/hca";
import { rootDomain } from "@/lib/domain";
import { hostnameOf, isAppHost } from "@/lib/hosts";

const HANDOFF_TTL_MS = 60_000;

const HANDOFF_PATH = "/auth/handoff";

// Set on the custom domain when someone starts signing in there, and part of
// the token that comes back. Without it, a link made by one person would sign
// whoever opens it in as them.
// "__Host-" keeps the domain's other subdomains from setting it.
export const HANDOFF_COOKIE = "__Host-rsvp_handoff";
const NONCE = /^[A-Za-z0-9_-]{22}$/;

// Keeps the one they have, so signing in from two tabs works.
export function handoffNonce(held: string | undefined): string {
  return held && NONCE.test(held) ? held : randomBytes(16).toString("base64url");
}

type Destination = { host: string; nonce: string };

// The "handoff" prefix keeps these from ever verifying as a session token,
// and each token is bound to the one custom domain and browser it was made for.
function mac(secret: string, to: Destination, body: string): Buffer {
  return createHmac("sha256", secret)
    .update(`handoff\n${to.host}\n${to.nonce}\n${body}`)
    .digest();
}

// v is their session_version, so signing out also ends a token not yet used.
type Who = { uid: number; v: number };

// A one-minute token that carries a signed-in user from hackclub.rsvp to one
// custom domain, where it is swapped for that host's own session cookie.
export function signHandoff(
  { uid, v }: Who,
  to: Destination,
  secret: string,
  now = Date.now(),
): string {
  const body = `${uid}.${v}.${now + HANDOFF_TTL_MS}`;
  return `${body}.${mac(secret, to, body).toString("base64url")}`;
}

export function verifyHandoff(
  token: string,
  to: Destination,
  secret: string,
  now = Date.now(),
): Who | null {
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [uidPart, vPart, expiry, signature] = parts;

  const uid = Number(uidPart);
  const v = Number(vPart);
  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(uid) || uid <= 0) return null;
  if (!Number.isSafeInteger(v) || v < 0) return null;
  if (!Number.isFinite(expiresAt) || now >= expiresAt) return null;

  const expected = mac(secret, to, `${uidPart}.${vPart}.${expiry}`);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  return { uid, v };
}

export type CustomReturnTo = Destination & { path: string };

// The returnTo for signing in from a custom domain: its handoff URL, still
// without a token.
export function customReturnTo({ host, path, nonce }: CustomReturnTo): string {
  const url = new URL(`https://${host}${HANDOFF_PATH}`);
  url.searchParams.set("next", path);
  url.searchParams.set("nonce", nonce);
  return url.toString();
}

// The reverse of customReturnTo. Null for anything else: app hosts, non-https
// URLs, ports and credentials. The caller still has to check that the host is
// an active custom domain.
export function parseCustomReturnTo(raw: string | null): CustomReturnTo | null {
  if (!raw?.startsWith("https://")) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  if (isAppHost(url.hostname) || url.pathname !== HANDOFF_PATH) return null;
  const nonce = url.searchParams.get("nonce") ?? "";
  if (!NONCE.test(nonce)) return null;
  return {
    host: url.hostname,
    path: safeReturnTo(url.searchParams.get("next"), "/"),
    nonce,
  };
}

export function handoffUrl(
  target: CustomReturnTo,
  who: Who,
  secret: string,
  now = Date.now(),
): string {
  const url = new URL(customReturnTo(target));
  url.searchParams.set("token", signHandoff(who, target, secret, now));
  return url.toString();
}

// Asks before a signed-in visitor's identity goes to someone else's domain.
export function continueUrl(target: CustomReturnTo): string {
  return `/login/continue?returnTo=${encodeURIComponent(customReturnTo(target))}`;
}

// Where a signed-out visitor to an event page on `host` goes to sign in.
// Login only exists on the root domain (and local dev hosts). An organizer's
// custom domain sends them to hackclub.rsvp, which hands them back here
// afterwards. An event's own subdomain (slug.hackclub.rsvp) sends them there
// too: every path on it belongs to the event, so /login on it is a 404.
// page is "<slug>" or "<slug>/<sub>", with any query to come back with.
// nonce is what the caller stored in HANDOFF_COOKIE; only custom domains use it.
export function signInUrl(
  host: string,
  page: string,
  nonce: string,
  root: string = rootDomain(),
): string {
  const hostname = hostnameOf(host);
  if (hostname.endsWith(`.${root}`)) {
    return `https://${root}/login?returnTo=/e/${page}`;
  }
  if (isAppHost(hostname, root)) return `/login?returnTo=/e/${page}`;
  // On a custom domain the program is the root, so its slug isn't in the path.
  const path = page.replace(/^[^/?]+\/?/, "/");
  const back = customReturnTo({ host: hostname, path, nonce });
  return `https://${root}/login?returnTo=${encodeURIComponent(back)}`;
}

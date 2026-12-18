import { createHmac, timingSafeEqual } from "node:crypto";
import { safeReturnTo } from "@/lib/hca";
import { rootDomain } from "@/lib/domain";
import { hostnameOf, isAppHost } from "@/lib/hosts";

const HANDOFF_TTL_MS = 60_000;

// The "handoff" prefix keeps these from ever verifying as a session token,
// and the host binds each token to the one custom domain it was made for.
function mac(secret: string, host: string, body: string): Buffer {
  return createHmac("sha256", secret)
    .update(`handoff\n${host}\n${body}`)
    .digest();
}

// A one-minute token that carries a signed-in user from hackclub.rsvp to one
// custom domain, where it is swapped for that host's own session cookie.
export function signHandoff(
  uid: number,
  host: string,
  secret: string,
  now = Date.now(),
): string {
  const body = `${uid}.${now + HANDOFF_TTL_MS}`;
  return `${body}.${mac(secret, host, body).toString("base64url")}`;
}

export function verifyHandoff(
  token: string,
  host: string,
  secret: string,
  now = Date.now(),
): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [uidPart, expiry, signature] = parts;

  const uid = Number(uidPart);
  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(uid) || uid <= 0) return null;
  if (!Number.isFinite(expiresAt) || now >= expiresAt) return null;

  const expected = mac(secret, host, `${uidPart}.${expiry}`);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  return uid;
}

export type CustomReturnTo = { host: string; path: string };

// "https://rsvp.theirysws.org/x" -> { host: "rsvp.theirysws.org", path: "/x" }.
// Null for app hosts, non-https URLs, ports and credentials. The caller still
// has to check that the host is an active custom domain.
export function parseCustomReturnTo(raw: string | null): CustomReturnTo | null {
  if (!raw?.startsWith("https://")) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  if (isAppHost(url.hostname)) return null;
  return {
    host: url.hostname,
    path: safeReturnTo(url.pathname + url.search, "/"),
  };
}

export function handoffUrl(
  target: CustomReturnTo,
  uid: number,
  secret: string,
  now = Date.now(),
): string {
  const url = new URL(`https://${target.host}/auth/handoff`);
  url.searchParams.set("token", signHandoff(uid, target.host, secret, now));
  url.searchParams.set("next", target.path);
  return url.toString();
}

// Where a signed-out visitor to an event page on `host` goes to sign in.
// Login only exists on the root domain (and local dev hosts). An organizer's
// custom domain sends them to hackclub.rsvp, which hands them back here
// afterwards. An event's own subdomain (slug.hackclub.rsvp) sends them there
// too: every path on it belongs to the event, so /login on it is a 404.
export function signInUrl(
  host: string,
  slug: string,
  root: string = rootDomain(),
): string {
  const hostname = hostnameOf(host);
  if (hostname.endsWith(`.${root}`)) {
    return `https://${root}/login?returnTo=/e/${slug}`;
  }
  if (isAppHost(hostname, root)) return `/login?returnTo=/e/${slug}`;
  // On a custom domain the program is the root, so only a sub-RSVP ("<slug>/
  // <sub>") has a path to come back to.
  const sub = slug.split("/")[1] ?? "";
  const back = encodeURIComponent(`https://${hostname}/${sub}`);
  return `https://${root}/login?returnTo=${back}`;
}

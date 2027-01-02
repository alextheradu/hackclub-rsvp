import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { rootDomain } from "./domain";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Not "session": that name belongs to the older cookie that only the main
// site could read, and two cookies with one name can't be told apart.
export const SESSION_COOKIE = "rsvp_session";
// Never read, only removed: nothing it held has a session_version. Drop this
// once the last of them has expired (2027-01-15).
export const LEGACY_SESSION_COOKIE = "session";

// The Domain to set on the session cookie so every event subdomain shares the
// sign-in, or undefined to keep it on this host alone (custom domains, local
// development). Every subdomain of the root domain is served by this app.
export function sessionCookieDomain(
  host: string,
  root: string = rootDomain(),
): string | undefined {
  const name = host.trim().toLowerCase().replace(/:\d+$/, "");
  const base = root.replace(/:\d+$/, "");
  if (!base.includes(".") || isIP(base)) return undefined;
  return name === base || name.endsWith(`.${base}`) ? base : undefined;
}

type CookieStore = {
  set(name: string, value: string, options: object): unknown;
  delete(name: string): unknown;
};

export function clearSession(store: CookieStore, host: string): void {
  // A cookie is only removed by the same Domain it was set with.
  store.set(SESSION_COOKIE, "", {
    path: "/",
    maxAge: 0,
    domain: sessionCookieDomain(host),
  });
  store.delete(LEGACY_SESSION_COOKIE);
}

function sign(secret: string, signedPart: string): Buffer {
  return createHmac("sha256", secret).update(signedPart).digest();
}

// v is the person's session_version. host is set for a sign-in that only counts
// on that custom domain. Its owner controls the DNS, so they can read any
// cookie or token sent there.
export function signSession(
  payload: { uid: number; v: number; host?: string },
  secret: string,
  now = Date.now(),
): string {
  const payloadSegment = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );
  const expiresAt = now + SESSION_TTL_MS;
  const signature = sign(secret, `${payloadSegment}.${expiresAt}`).toString(
    "base64url",
  );
  return `${payloadSegment}.${expiresAt}.${signature}`;
}

// Only accepts a custom domain's session when asked for that very host, so
// everything that doesn't ask is out of its reach. A session with no v is from
// before custom domains got sessions of their own: one made there looks just
// like one made here, so none of them count any more.
export function verifySession(
  token: string,
  secret: string,
  now = Date.now(),
  host: string | null = null,
): { uid: number; v: number } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [payloadSegment, expiry, signature] = parts;

  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || now >= expiresAt) return null;

  const expected = sign(secret, `${payloadSegment}.${expiry}`);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }

  try {
    const payload: unknown = JSON.parse(
      Buffer.from(payloadSegment, "base64url").toString("utf8"),
    );
    if (
      typeof payload === "object" &&
      payload !== null &&
      "uid" in payload &&
      typeof payload.uid === "number" &&
      "v" in payload &&
      typeof payload.v === "number" &&
      ("host" in payload ? payload.host : null) === host
    ) {
      return { uid: payload.uid, v: payload.v };
    }
  } catch {}
  return null;
}

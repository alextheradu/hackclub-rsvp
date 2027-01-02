import { timingSafeEqual } from "node:crypto";

const TOKEN_URL = "https://auth.hackclub.com/oauth/token";
const AUTHORIZE_URL = "https://auth.hackclub.com/oauth/authorize";
const SCOPE = "openid profile email name slack_id verification_status";
// Without one, a sign-in waits for as long as Hack Club Auth says nothing.
const TIMEOUT_MS = 10_000;

export type HcaProfile = {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  given_name?: string;
  family_name?: string;
  nickname?: string;
  slack_id?: string;
  verification_status?: string;
  ysws_eligible?: boolean;
};

export function buildAuthorizeUrl(state: string): string {
  const clientId = process.env.HCA_CLIENT_ID;
  const redirectUri = process.env.HCA_REDIRECT_URI;
  if (!clientId || !redirectUri)
    throw new Error("HCA_CLIENT_ID and HCA_REDIRECT_URI must be set");
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("state", state);
  return url.toString();
}

// The state cookie belongs to whichever host served /login, and Hack Club
// Auth always returns to HCA_REDIRECT_URI's host. A login started on any
// other host that serves the app (www., dev., an alias) could never finish:
// the callback saw no cookie and answered "Invalid state". Returns where
// /login has to be restarted, or null when this host is the right one.
export function loginOnCallbackHost(
  host: string,
  params: URLSearchParams,
): string | null {
  const redirectUri = process.env.HCA_REDIRECT_URI;
  // "moved" marks a request this already redirected, so a proxy that rewrites
  // Host can't turn it into a loop.
  if (!redirectUri || params.has("moved")) return null;
  const callback = new URL(redirectUri);
  if (host.trim().toLowerCase() === callback.host) return null;
  const target = new URL("/login", callback.origin);
  const returnTo = params.get("returnTo");
  if (returnTo) target.searchParams.set("returnTo", returnTo);
  target.searchParams.set("moved", "1");
  return target.toString();
}

export function checkState(
  cookie: string | undefined,
  param: string | null,
): boolean {
  if (!cookie || !param) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(param);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function safeReturnTo(
  raw: string | null,
  fallback = "/dashboard",
): string {
  if (raw == null || !raw.startsWith("/")) return fallback;
  if (raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001F\u007F]/.test(raw)) return fallback;
  return raw;
}

export async function exchangeCode(
  code: string,
): Promise<{ accessToken: string }> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: process.env.HCA_CLIENT_ID ?? "",
      client_secret: process.env.HCA_CLIENT_SECRET ?? "",
      redirect_uri: process.env.HCA_REDIRECT_URI ?? "",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HCA token exchange failed with status ${res.status}`);
  }
  const data = await res.json();
  if (typeof data.access_token !== "string") {
    throw new Error("HCA token response had no access_token");
  }
  // The scopes go through the visitor's browser, which can drop one. Without
  // slack_id we couldn't tell who they are on Slack, or that they're banned.
  if (
    typeof data.scope === "string" &&
    !data.scope.split(/\s+/).includes("slack_id")
  ) {
    throw new Error("HCA token was granted without slack_id");
  }
  return { accessToken: data.access_token };
}

export async function fetchUserinfo(accessToken: string): Promise<HcaProfile> {
  const res = await fetch("https://auth.hackclub.com/oauth/userinfo", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HCA userinfo fetch failed with status ${res.status}`);
  }
  const data = await res.json();
  if (typeof data.sub !== "string") {
    throw new Error("HCA userinfo response had no sub");
  }
  return data as HcaProfile;
}

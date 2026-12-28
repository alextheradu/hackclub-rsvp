import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import {
  checkState,
  exchangeCode,
  fetchUserinfo,
  safeReturnTo,
} from "@/lib/hca";
import { continueUrl } from "@/lib/handoff";
import { activeCustomReturnTo } from "@/lib/host-cache";
import { acceptInvites } from "@/lib/event-organizers";
import { inviteOrganizers } from "@/lib/organizer-invite";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  sessionCookieDomain,
  signSession,
} from "@/lib/session";
import { fetchSlackProfile } from "@/lib/slack";
import { markSignedUp, upsertUser } from "@/lib/users";

const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

const REASONS = {
  expired: "That sign-in link expired or was already used.",
  no_answer:
    "Hack Club Auth didn't answer, or that sign-in link was already used.",
};

// The link back in is the way out of a sign-in that went wrong. This isn't
// escaped, so it only takes the reasons above, never text from a request.
const tryAgain = (why: keyof typeof REASONS) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign-in didn't finish</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#17171c;color:#f5f5f7;font:17px/1.5 system-ui,sans-serif">
<main style="max-width:26rem;padding:24px">
<h1 style="margin:0 0 8px;font-size:28px;line-height:1.2">Sign-in didn't finish</h1>
<p style="margin:0 0 20px;color:#b4b4bd">${REASONS[why]} Nothing is wrong with your account.</p>
<a href="/login" style="color:inherit;font-weight:600">Try again</a>
</main>
</body>
</html>`;

function tryAgainPage(status: number, why: keyof typeof REASONS): Response {
  return new Response(tryAgain(why), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(request: Request) {
  if (!(await hit(`callback:ip:${clientIp(request)}`, 20, 60)).allowed) {
    return tooManyRequests();
  }
  const store = await cookies();
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");

  const params = new URL(request.url).searchParams;
  if (!checkState(store.get("hca_state")?.value, params.get("state"))) {
    // A callback opened twice lands here the second time, already signed in.
    if (await getCurrentUser()) redirect(safeReturnTo(null));
    return tryAgainPage(400, "expired");
  }
  // One try per state, so a failed login can't be replayed with made-up codes.
  store.delete("hca_state");
  if (params.get("error")) {
    store.delete("hca_state");
    store.delete("hca_return_to");
    redirect("/");
  }
  const code = params.get("code");
  if (!code) {
    return new Response("Missing code", { status: 400 });
  }

  let uid: number;
  let banned: boolean;
  let v: number;
  try {
    const { accessToken } = await exchangeCode(code);
    const profile = await fetchUserinfo(accessToken);
    const { avatarUrl, slackName } = await fetchSlackProfile(profile.slack_id);
    ({
      id: uid,
      banned,
      sessionVersion: v,
    } = await upsertUser(profile, avatarUrl, slackName));
  } catch (error) {
    console.error(
      "login failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    // 503, not 502: Cloudflare swaps an origin 502 for its own bare
    // "error code: 502" page, and this one has the way back in.
    return tryAgainPage(503, "no_answer");
  }

  if (banned) {
    store.delete("hca_return_to");
    return new Response("This account is suspended.", { status: 403 });
  }

  // Before inviteOrganizers, so events joined here get the channel invite too.
  try {
    await acceptInvites(uid);
  } catch (error) {
    console.error(
      "invite accept failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }

  const rawReturnTo = store.get("hca_return_to")?.value ?? null;

  // Not people signing in to RSVP: their returnTo is the event's page, while
  // the sign-up button's is the plain dashboard. Also catches a Slack ID added
  // since they signed up. A missed invite shouldn't block signing in.
  try {
    if (rawReturnTo === "/dashboard") await markSignedUp(uid);
    await inviteOrganizers({ userId: uid });
  } catch (error) {
    console.error(
      "organizer invite enqueue failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }

  // Checked again here: the domain may have been removed since /login.
  const custom = await activeCustomReturnTo(rawReturnTo);
  store.delete("hca_return_to");
  store.set(SESSION_COOKIE, signSession({ uid, v }, secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
    domain: sessionCookieDomain(request.headers.get("host") ?? ""),
  });
  // Otherwise an older sign-in as someone else would outlive this one.
  store.delete(LEGACY_SESSION_COOKIE);
  redirect(custom ? continueUrl(custom) : safeReturnTo(rawReturnTo));
}

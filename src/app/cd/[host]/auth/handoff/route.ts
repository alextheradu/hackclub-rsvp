import { NextResponse } from "next/server";
import { verifyHandoff } from "@/lib/handoff";
import { safeReturnTo } from "@/lib/hca";
import { cachedActiveHost } from "@/lib/host-cache";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { SESSION_COOKIE, SESSION_TTL_MS, signSession } from "@/lib/session";

// Reached as https://<custom domain>/auth/handoff?token=...&next=/...
// after signing in on hackclub.rsvp. Swaps the one-minute token for a
// session cookie that belongs to this custom domain only.
export async function GET(
  request: Request,
  ctx: RouteContext<"/cd/[host]/auth/handoff">,
) {
  if (!(await hit(`handoff:ip:${clientIp(request)}`, 20, 60)).allowed) {
    return tooManyRequests();
  }
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");

  // [host] comes from the request's Host header via src/proxy.ts.
  const { host } = await ctx.params;
  if (!(await cachedActiveHost(host))) {
    return new Response("Not found", { status: 404 });
  }
  const params = new URL(request.url).searchParams;
  const next = safeReturnTo(params.get("next"), "/");
  const uid = verifyHandoff(params.get("token") ?? "", host, secret);

  // An expired or bad token just lands signed out; signing in again works.
  const response = NextResponse.redirect(`https://${host}${next}`, 303);
  // Keeps the token out of the Referer header sent to the next page.
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  if (uid !== null) {
    response.cookies.set(SESSION_COOKIE, signSession({ uid }, secret), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_TTL_MS / 1000,
    });
  }
  return response;
}

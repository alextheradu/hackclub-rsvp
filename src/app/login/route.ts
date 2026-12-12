import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { handoffUrl } from "@/lib/handoff";
import { buildAuthorizeUrl, safeReturnTo } from "@/lib/hca";
import { activeCustomReturnTo } from "@/lib/host-cache";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";

export async function GET(request: Request) {
  if (!(await hit(`login:ip:${clientIp(request)}`, 20, 60)).allowed) {
    return tooManyRequests();
  }
  const store = await cookies();
  const raw = new URL(request.url).searchParams.get("returnTo");

  // Coming from an organizer's custom domain: someone already signed in here
  // goes straight back with a handoff token, skipping Hack Club Auth.
  const custom = await activeCustomReturnTo(raw);
  if (custom) {
    const user = await getCurrentUser();
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("SESSION_SECRET is not set");
    if (user) redirect(handoffUrl(custom, user.id, secret));
  }
  const returnTo = custom
    ? `https://${custom.host}${custom.path}`
    : safeReturnTo(raw);
  const state = randomBytes(32).toString("base64url");
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600, // 10 minutes
  } as const;
  store.set("hca_state", state, cookieOptions);
  store.set("hca_return_to", returnTo, cookieOptions);
  redirect(buildAuthorizeUrl(state));
}

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { continueUrl, customReturnTo } from "@/lib/handoff";
import {
  buildAuthorizeUrl,
  loginOnCallbackHost,
  safeReturnTo,
} from "@/lib/hca";
import { activeCustomReturnTo } from "@/lib/host-cache";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { clearSession } from "@/lib/session";

export async function GET(request: Request) {
  // When a server action redirects here, Next first fetches this page itself
  // with the visitor's headers. Hack Club Auth answers their X-Forwarded-Host
  // by redirecting to itself forever. With nothing to show, the browser comes
  // here on its own.
  if (request.headers.has("rsc")) return new Response(null, { status: 204 });
  if (!(await hit(`login:ip:${clientIp(request)}`, 20, 60)).allowed) {
    return tooManyRequests();
  }
  const params = new URL(request.url).searchParams;
  const elsewhere = loginOnCallbackHost(
    request.headers.get("host") ?? "",
    params,
  );
  if (elsewhere) redirect(elsewhere);
  const store = await cookies();
  const raw = params.get("returnTo");

  // Coming from an organizer's custom domain: someone already signed in here
  // skips Hack Club Auth.
  const custom = await activeCustomReturnTo(raw);
  const user = await getCurrentUser();
  if (custom && user) redirect(continueUrl(custom));
  // A session that was ended on another device still looks signed in to
  // src/proxy.ts, which would keep sending them here from the home page.
  if (!user) clearSession(store, request.headers.get("host") ?? "");
  const returnTo = custom ? customReturnTo(custom) : safeReturnTo(raw);
  const state = randomBytes(32).toString("base64url");
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // Long enough to create a Hack Club account and verify an email on the
    // way; at 10 minutes, slow first sign-ins came back to "Invalid state".
    maxAge: 3600,
  } as const;
  store.set("hca_state", state, cookieOptions);
  store.set("hca_return_to", returnTo, cookieOptions);
  redirect(buildAuthorizeUrl(state));
}

import { NextResponse, type NextRequest } from "next/server";
import { rewriteTarget } from "@/lib/hosts";
import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  verifySession,
} from "@/lib/session";

// Only that the cookie is ours and not expired; no database lookup. Enough
// to pick a page, never to grant access: the dashboard still checks the user.
function signedIn(request: NextRequest): boolean {
  const secret = process.env.SESSION_SECRET;
  const token =
    request.cookies.get(SESSION_COOKIE)?.value ??
    request.cookies.get(LEGACY_SESSION_COOKIE)?.value;
  return Boolean(secret && token && verifySession(token, secret));
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const target = rewriteTarget(request.headers.get("host") ?? "", pathname);
  if (!target) {
    // "/" with no rewrite is the landing page, which a signed-in visitor has
    // no use for. A relative Location keeps whatever host and scheme the
    // visitor used; behind the tunnel this server doesn't see the real ones.
    if (pathname === "/" && signedIn(request)) {
      return new NextResponse(null, {
        status: 307,
        headers: { Location: "/dashboard", "Cache-Control": "no-store" },
      });
    }
    return NextResponse.next();
  }
  const url = request.nextUrl.clone();
  url.pathname = target;
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

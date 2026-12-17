import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  sessionCookieDomain,
} from "@/lib/session";

export async function POST(request: Request) {
  const store = await cookies();
  // A cookie is only removed by the same Domain it was set with.
  store.set(SESSION_COOKIE, "", {
    path: "/",
    maxAge: 0,
    domain: sessionCookieDomain(request.headers.get("host") ?? ""),
  });
  store.delete(LEGACY_SESSION_COOKIE);
  redirect("/");
}

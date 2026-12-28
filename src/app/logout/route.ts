import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { clearSession } from "@/lib/session";
import { endSessions } from "@/lib/users";

export async function POST(request: Request) {
  // Not just this cookie: a copy of it, or one on a custom domain, would
  // otherwise go on working for the rest of its 30 days.
  const user = await getCurrentUser();
  if (user) await endSessions(user.id);
  const store = await cookies();
  clearSession(store, request.headers.get("host") ?? "");
  redirect("/");
}

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { escapeHtml } from "@/lib/email-templates";
import { customReturnTo, handoffUrl } from "@/lib/handoff";
import { activeCustomReturnTo } from "@/lib/host-cache";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { sessionVersion } from "@/lib/users";

const page = (host: string, returnTo: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Continue to ${escapeHtml(host)}?</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#17171c;color:#f5f5f7;font:17px/1.5 system-ui,sans-serif">
<main style="max-width:26rem;padding:24px">
<h1 style="margin:0 0 8px;font-size:28px;line-height:1.2;overflow-wrap:anywhere">Continue to ${escapeHtml(host)}?</h1>
<p style="margin:0 0 20px;color:#b4b4bd">Its organizers will be able to see your name, email and Slack ID.</p>
<form method="post" style="display:flex;gap:20px;align-items:center">
<input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}">
<button style="font:inherit;font-weight:600;padding:10px 18px;border:0;border-radius:8px;background:#ec3750;color:#fff;cursor:pointer">Continue</button>
<a href="/" style="color:inherit">Cancel</a>
</form>
</main>
</body>
</html>`;

const HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

// Not /login's own limit: a whole class signing in from one school address
// passes here twice each.
const allowed = async (request: Request) =>
  (await hit(`continue:ip:${clientIp(request)}`, 200, 60)).allowed;

// The stop between signing in here and going back to an organizer's custom
// domain. Whoever owns the domain can read what is sent there, so no other
// site may send a visitor through without them agreeing.
export async function GET(request: Request) {
  if (!(await allowed(request))) {
    return tooManyRequests();
  }
  const raw = new URL(request.url).searchParams.get("returnTo");
  const target = await activeCustomReturnTo(raw);
  if (!target) redirect("/dashboard");
  const returnTo = customReturnTo(target);
  if (!(await getCurrentUser())) {
    redirect(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }
  return new Response(page(target.host, returnTo), {
    headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" },
  });
}

// The session cookie is SameSite=Lax, so a form on another site arrives here
// signed out.
export async function POST(request: Request) {
  if (!(await allowed(request))) {
    return tooManyRequests();
  }
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const raw = (await request.formData()).get("returnTo");
  const target = await activeCustomReturnTo(
    typeof raw === "string" ? raw : null,
  );
  const user = target && (await getCurrentUser());
  return new Response(null, {
    status: 303,
    headers: {
      ...HEADERS,
      Location: user
        ? handoffUrl(
            target,
            { uid: user.id, v: await sessionVersion(user.id) },
            secret,
          )
        : "/dashboard",
    },
  });
}

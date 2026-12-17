import { GET as eventLogo } from "@/app/e/[slug]/logo/[file]/route";
import { cachedActiveHost } from "@/lib/host-cache";

// The same image as /e/[slug]/logo/[file], reached through an organizer's
// custom domain. Rate limiting happens in the shared handler.
export async function GET(
  request: Request,
  ctx: RouteContext<"/cd/[host]/logo/[file]">,
) {
  const { host, file } = await ctx.params;
  const found = await cachedActiveHost(host);
  if (!found) return new Response("Not found", { status: 404 });
  return eventLogo(request, {
    params: Promise.resolve({ slug: found.slug, file }),
  });
}

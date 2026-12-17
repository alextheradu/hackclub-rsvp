import { GET as eventFont } from "@/app/e/[slug]/font/[file]/route";
import { cachedActiveHost } from "@/lib/host-cache";


export async function GET(
  request: Request,
  ctx: RouteContext<"/cd/[host]/font/[file]">,
) {
  const { host, file } = await ctx.params;
  const found = await cachedActiveHost(host);
  if (!found) return new Response("Not found", { status: 404 });
  return eventFont(request, {
    params: Promise.resolve({ slug: found.slug, file }),
  });
}

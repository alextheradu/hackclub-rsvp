import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { getEventByKey, getEventBySlug } from "@/lib/events";
import {
  CARD_SIZE,
  eventCard,
  homeCard,
  logoDataUrl,
} from "@/lib/link-preview";
import { r2FromEnv } from "@/lib/r2";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";

const notFound = () => new Response("Not found", { status: 404 });

function png(card: ReactElement, cacheControl: string) {
  return new ImageResponse(card, {
    ...CARD_SIZE,
    headers: { "Cache-Control": cacheControl },
  });
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ path?: string[] }> },
) {
  if (!(await hit(`og:ip:${clientIp(request)}`, 120, 60)).allowed) {
    return tooManyRequests();
  }
  const { path = [] } = await ctx.params;

  if (path.length === 1 && path[0] === "home") {
    const svg = await readFile(join(process.cwd(), "public/hackclub-mark.svg"));
    const mark = `data:image/svg+xml;base64,${svg.toString("base64")}`;
    // No version in this URL, so a day, not forever.
    return png(homeCard(mark), "public, max-age=86400");
  }
  if (path.length !== 2 || path[0] !== "event") return notFound();

  const event = await getEventByKey(path[1]);
  if (!event?.published) return notFound();
  const program = event.parentSlug
    ? await getEventBySlug(event.parentSlug)
    : null;
  if (event.parentSlug && !program?.published) return notFound();

  const logo = await logoDataUrl(
    event.logoKey ?? event.parentLogoKey,
    r2FromEnv(),
  );
  // A sub-RSVP wears its program's design, as on its page.
  const card = eventCard({ ...event, theme: (program ?? event).theme }, logo);
  // The URL carries a version that changes with the card (see previewVersion).
  return png(card, "public, max-age=31536000, immutable");
}

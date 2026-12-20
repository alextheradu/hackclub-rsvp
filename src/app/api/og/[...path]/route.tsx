import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { getEventByKey, getEventBySlug } from "@/lib/events";
import { CARD_SIZE, eventCard, homeCard } from "@/lib/link-preview";
import { r2FromEnv } from "@/lib/r2";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";

const notFound = () => new Response("Not found", { status: 404 });

function png(card: ReactElement, cacheControl: string) {
  return new ImageResponse(card, {
    ...CARD_SIZE,
    headers: { "Cache-Control": cacheControl },
  });
}

// Satori draws PNG and JPEG only; anything else, or storage being down,
// leaves the logo off rather than failing the card.
async function logoDataUrl(key: string | null): Promise<string | null> {
  const storage = r2FromEnv();
  if (!key || !storage) return null;
  try {
    const object = await storage.get(key);
    if (!object || !["image/png", "image/jpeg"].includes(object.contentType))
      return null;
    const base64 = Buffer.from(object.bytes).toString("base64");
    return `data:${object.contentType};base64,${base64}`;
  } catch {
    return null;
  }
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
    const svg = await readFile(join(process.cwd(), "public/icon-rounded.svg"));
    const mark = `data:image/svg+xml;base64,${svg.toString("base64")}`;
    // No version in this URL, so a day, not forever.
    return png(homeCard(mark), "public, max-age=86400");
  }
  if (path.length !== 2 || path[0] !== "event") return notFound();

  const event = await getEventByKey(path[1]);
  if (!event?.published) return notFound();
  if (event.parentSlug && !(await getEventBySlug(event.parentSlug))?.published)
    return notFound();

  const logo = await logoDataUrl(event.logoKey ?? event.parentLogoKey);
  // The URL carries a version that changes with the card (see previewVersion).
  return png(eventCard(event, logo), "public, max-age=31536000, immutable");
}

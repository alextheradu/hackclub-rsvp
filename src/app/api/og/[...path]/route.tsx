import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { getEventByKey, getEventBySlug } from "@/lib/events";
import {
  CARD_SIZE,
  eventCard,
  homeCard,
  homePreviewUrl,
  logoDataUrl,
  previewVersion,
} from "@/lib/link-preview";
import { r2FromEnv } from "@/lib/r2";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";

const notFound = () => new Response("Not found", { status: 404 });

// Drawing a card keeps the server's only thread busy, so the latest ones are
// kept and new ones are drawn one at a time.
const MAX_KEPT = 40;
const kept = new Map<string, ArrayBuffer>();
let drawing: Promise<unknown> = Promise.resolve();

// null when mayDraw says no, which is only asked when there is drawing to do:
// requests that waited for the same card cost nothing.
async function png(
  key: string,
  card: () => ReactElement,
  keep = true,
  mayDraw = async () => true,
) {
  const turn = drawing.then(async () => {
    const have = kept.get(key);
    if (have) return have;
    if (!(await mayDraw())) return null;
    const image = await new ImageResponse(card(), CARD_SIZE).arrayBuffer();
    if (keep) kept.set(key, image);
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
    return image;
  });
  drawing = turn.catch(() => {});
  return turn;
}

const send = (image: ArrayBuffer, cacheControl: string) =>
  new Response(image, {
    headers: { "Content-Type": "image/png", "Cache-Control": cacheControl },
  });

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
    const image = await png("home", () => homeCard(mark));
    // No version in this URL, so a day, not forever.
    return send(image!, "public, max-age=86400");
  }
  if (path.length !== 2 || path[0] !== "event") return notFound();

  const event = await getEventByKey(path[1]);
  if (!event?.published) return notFound();
  const program = event.parentSlug
    ? await getEventBySlug(event.parentSlug)
    : null;
  if (event.parentSlug && !program?.published) return notFound();

  // A sub-RSVP wears its program's design, as on its page.
  const drawn = { ...event, theme: (program ?? event).theme };
  const key = `${event.id}:${previewVersion(drawn)}`;
  // The URL carries a version that changes with the card (see previewVersion).
  const forGood = "public, max-age=31536000, immutable";
  const have = kept.get(key);
  if (have) return send(have, forGood);
  const logo = await logoDataUrl(
    event.logoKey ?? event.parentLogoKey,
    r2FromEnv(),
  );
  // Without its logo only because storage is down: nobody should keep it.
  const complete = logo !== undefined;
  // Each new card can also leave a font behind in memory, so an event only
  // gets so many a day.
  const mayDraw = async () =>
    (await hit(`og:event:${event.id}`, 100, 86400)).allowed;
  let image: ArrayBuffer | null;
  let cacheControl = complete ? forGood : "no-store";
  try {
    try {
      image = await png(
        key,
        () => eventCard(drawn, logo ?? null),
        complete,
        mayDraw,
      );
    } catch (error) {
      if (!logo) throw error;
      // A logo that passed the checks but can't be drawn, e.g. a truncated
      // file: the card without it, not kept, so a fixed logo shows up.
      console.error(`og: event ${event.id}: logo can't be drawn: ${error}`);
      image = await png(key, () => eventCard(drawn, null), false, mayDraw);
      cacheControl = "no-store";
    }
  } catch (error) {
    console.error(`og: event ${event.id}: card can't be drawn: ${error}`);
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (image) return send(image, cacheControl);
  return new Response(null, {
    status: 302,
    headers: { Location: homePreviewUrl(), "Cache-Control": "no-store" },
  });
}

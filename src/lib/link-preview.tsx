import { createHash } from "node:crypto";
import { rootDomain } from "@/lib/domain";
import type { PublicEvent } from "@/lib/events";
import { eventKey } from "@/lib/slug";
import { dateTile, formatEventWhen } from "@/lib/format";
import type { ObjectStorage } from "@/lib/r2";
import { themeMode } from "@/lib/theme";

type CardFields = Pick<
  PublicEvent,
  | "title"
  | "orgName"
  | "startsAt"
  | "endsAt"
  | "timezone"
  | "cancelled"
  | "theme"
  | "logoKey"
  | "parentTitle"
  | "parentLogoKey"
>;

// Changes whenever the card would look different, so apps that cache an
// image by its URL fetch the new one after an edit.
export function previewVersion(event: CardFields): string {
  const { accent, background, mode, showHost } = event.theme;
  const drawn = [
    event.title,
    event.orgName,
    event.startsAt?.toISOString() ?? null,
    event.endsAt?.toISOString() ?? null,
    event.timezone,
    event.cancelled,
    accent,
    background,
    mode,
    showHost,
    event.logoKey,
    event.parentTitle,
    event.parentLogoKey,
  ];
  return createHash("sha256")
    .update(JSON.stringify(drawn))
    .digest("hex")
    .slice(0, 10);
}

// On the root domain for every page, custom domains included: /api is never
// rewritten to an event (it's a reserved slug).
export function eventPreviewUrl(
  event: CardFields & { slug: string; parentSlug: string | null },
  root: string = rootDomain(),
): string {
  return `https://${root}/api/og/event/${eventKey(event)}?v=${previewVersion(event)}`;
}

export function homePreviewUrl(root: string = rootDomain()): string {
  return `https://${root}/api/og/home`;
}

// Width and height from a PNG or JPEG header, or null if unreadable.
function imageSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Each only by its own first bytes, or a JPEG could carry a small fake PNG
  // header in a comment and be drawn at its real, huge size.
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // JPEG: walk the segments to the start-of-frame marker.
  if (bytes.length < 2 || view.getUint16(0) !== 0xffd8) return null;
  let i = 2;
  while (i + 9 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1];
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
    }
    i += 2 + view.getUint16(i + 2);
  }
  return null;
}

// Rasterizing is sized by pixels, not bytes: a 197 KB flat 8000x8000 PNG
// took the server to 755 MB. Bigger logos are left off the card.
const LOGO_MAX_SIDE = 1024;

// Satori draws PNG and JPEG only; anything else, or storage being down,
// leaves the logo off rather than failing the card. undefined means storage
// was down, so the next try may well have it.
export async function logoDataUrl(
  key: string | null,
  storage: ObjectStorage | null,
): Promise<string | null | undefined> {
  if (!key || !storage) return null;
  try {
    const object = await storage.get(key);
    if (!object || !["image/png", "image/jpeg"].includes(object.contentType))
      return null;
    const size = imageSize(object.bytes);
    if (!size || size.width > LOGO_MAX_SIDE || size.height > LOGO_MAX_SIDE)
      return null;
    const base64 = Buffer.from(object.bytes).toString("base64");
    return `data:${object.contentType};base64,${base64}`;
  } catch {
    return undefined;
  }
}

// A multi-day event's full line runs into the corner text, so the card shows
// just its days.
export function cardWhen(
  event: Pick<CardFields, "startsAt" | "endsAt" | "timezone">,
): string | null {
  const { startsAt, endsAt, timezone } = event;
  if (!startsAt && !endsAt) return null;
  const full = formatEventWhen(startsAt, endsAt, timezone);
  if (!startsAt || !endsAt) return full;
  const from = dateTile(startsAt, timezone);
  const to = dateTile(endsAt, timezone);
  if (
    `${from.month} ${from.day} ${from.year}` ===
    `${to.month} ${to.day} ${to.year}`
  )
    return full;
  return full.split(" · ")[0];
}

// Satori can't read oklch, so the page's neutrals are written out as hex.
const NEUTRALS = {
  dark: { background: "#121216", text: "#f5f5f7", muted: "#a1a1aa" },
  light: { background: "#fafafa", text: "#1c1c21", muted: "#5f5f6b" },
};

export const CARD_SIZE = { width: 1200, height: 630 };

export function eventCard(event: CardFields, logo: string | null) {
  const colors = NEUTRALS[themeMode(event.theme)];
  const background = event.theme.background ?? colors.background;
  const line = event.cancelled ? "Cancelled" : cardWhen(event);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: 80,
        background,
        color: colors.text,
      }}
    >
      <div style={{ display: "flex", height: 72 }}>
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logo}
            alt=""
            height={72}
            // A very wide logo stops at the card's padding.
            style={{ objectFit: "contain", maxWidth: 1040 }}
          />
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div
          style={{
            display: "block",
            lineClamp: 2,
            fontSize: event.title.length > 30 ? 64 : 84,
            lineHeight: 1.05,
            letterSpacing: "-0.03em",
            wordBreak: "break-word",
          }}
        >
          {event.title}
        </div>
        {(event.parentTitle || event.theme.showHost) && (
          <div
            style={{
              display: "block",
              lineClamp: 1,
              fontSize: 34,
              color: colors.muted,
            }}
          >
            {event.parentTitle
              ? `Part of ${event.parentTitle}`
              : `by ${event.orgName}`}
          </div>
        )}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 32,
          fontSize: 30,
          color: colors.muted,
        }}
      >
        <div
          style={{
            display: "flex",
            flex: 1,
            minWidth: 0,
            alignItems: "center",
            gap: 16,
          }}
        >
          {line && (
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: 999,
                background: event.theme.accent,
              }}
            />
          )}
          {line}
        </div>
        <div style={{ display: "flex", flexShrink: 0, fontSize: 26 }}>
          hackclub.rsvp
        </div>
      </div>
    </div>
  );
}

export function homeCard(mark: string) {
  const colors = NEUTRALS.dark;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: 28,
        width: "100%",
        height: "100%",
        padding: 96,
        background: colors.background,
        color: colors.text,
      }}
    >
      {/* The plain mark on a red tile: the prod rasterizer (resvg) draws
          nothing for icon-rounded.svg's mask and gradient. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 112,
          height: 112,
          borderRadius: 26,
          background: "#ec3750",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mark} alt="" width={40} height={65} />
      </div>
      <div style={{ display: "flex", fontSize: 104, letterSpacing: "-0.04em" }}>
        hackclub.rsvp
      </div>
      <div style={{ display: "flex", fontSize: 38, color: colors.muted }}>
        RSVPs for Hack Club events and YSWS programs.
      </div>
    </div>
  );
}

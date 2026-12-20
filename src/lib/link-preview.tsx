import { createHash } from "node:crypto";
import { rootDomain } from "@/lib/domain";
import type { PublicEvent } from "@/lib/events";
import { eventKey } from "@/lib/slug";
import { formatEventWhen } from "@/lib/format";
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
  const { accent, background, mode } = event.theme;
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

// Satori can't read oklch, so the page's neutrals are written out as hex.
const NEUTRALS = {
  dark: { background: "#121216", text: "#f5f5f7", muted: "#a1a1aa" },
  light: { background: "#fafafa", text: "#1c1c21", muted: "#5f5f6b" },
};

export const CARD_SIZE = { width: 1200, height: 630 };

export function eventCard(event: CardFields, logo: string | null) {
  const colors = NEUTRALS[themeMode(event.theme)];
  const background = event.theme.background ?? colors.background;
  const when =
    event.startsAt || event.endsAt
      ? formatEventWhen(event.startsAt, event.endsAt, event.timezone)
      : null;
  const line = event.cancelled ? "Cancelled" : when;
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
          <img src={logo} alt="" height={72} style={{ objectFit: "contain" }} />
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
        <div style={{ display: "flex", fontSize: 34, color: colors.muted }}>
          {event.parentTitle
            ? `Part of ${event.parentTitle}`
            : `by ${event.orgName}`}
        </div>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 30,
          color: colors.muted,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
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
        <div style={{ display: "flex", fontSize: 26 }}>hackclub.rsvp</div>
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
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={mark} alt="" width={112} height={112} />
      <div style={{ display: "flex", fontSize: 104, letterSpacing: "-0.04em" }}>
        hackclub.rsvp
      </div>
      <div style={{ display: "flex", fontSize: 38, color: colors.muted }}>
        RSVPs for Hack Club events and YSWS programs.
      </div>
    </div>
  );
}

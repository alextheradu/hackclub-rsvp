import { describe, expect, it } from "vitest";
import type { PublicEvent } from "@/lib/events";
import {
  cardWhen,
  eventCard,
  eventPreviewUrl,
  homePreviewUrl,
  logoDataUrl,
  previewVersion,
} from "@/lib/link-preview";
import type { ObjectStorage } from "@/lib/r2";
import { DEFAULT_THEME } from "@/lib/theme";

function event(overrides: Partial<PublicEvent> = {}): PublicEvent {
  return {
    slug: "hack-night",
    title: "Hack Night",
    orgName: "Club",
    startsAt: new Date("2027-01-10T23:00:00Z"),
    endsAt: null,
    timezone: "America/New_York",
    cancelled: false,
    theme: DEFAULT_THEME,
    logoKey: null,
    parentSlug: null,
    parentTitle: null,
    parentLogoKey: null,
    ...overrides,
  } as PublicEvent;
}

describe("previewVersion", () => {
  it("is the same for the same card", () => {
    expect(previewVersion(event())).toBe(previewVersion(event()));
    expect(previewVersion(event())).toMatch(/^[0-9a-f]{10}$/);
  });

  it("changes when anything drawn on the card changes", () => {
    const base = previewVersion(event());
    expect(previewVersion(event({ title: "Hack Night 2" }))).not.toBe(base);
    expect(
      previewVersion(event({ theme: { ...DEFAULT_THEME, accent: "#00ff00" } })),
    ).not.toBe(base);
    expect(previewVersion(event({ logoKey: "logos/1/a.png" }))).not.toBe(base);
    expect(previewVersion(event({ cancelled: true }))).not.toBe(base);
    expect(
      previewVersion(event({ theme: { ...DEFAULT_THEME, showHost: false } })),
    ).not.toBe(base);
  });
});

describe("eventPreviewUrl", () => {
  it("points at the root domain's image route, with the version", () => {
    const sub = event({
      slug: "kickoff",
      parentSlug: "program",
      parentTitle: "Program",
    });
    expect(eventPreviewUrl(sub, "hackclub.rsvp")).toBe(
      `https://hackclub.rsvp/api/og/event/program.kickoff?v=${previewVersion(sub)}`,
    );
  });
});

describe("homePreviewUrl", () => {
  it("points at the landing image", () => {
    expect(homePreviewUrl("hackclub.rsvp")).toBe(
      "https://hackclub.rsvp/api/og/home",
    );
  });
});

// Just the header bytes the size check reads.
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function jpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    0x03,
  ]);
}

function storage(bytes: Uint8Array, contentType: string): ObjectStorage {
  return {
    get: async () => ({ bytes, contentType }),
    put: async () => {},
    delete: async () => {},
  };
}

describe("logoDataUrl", () => {
  it("embeds a normal-size PNG or JPEG logo", async () => {
    expect(await logoDataUrl("k", storage(png(512, 256), "image/png"))).toMatch(
      /^data:image\/png;base64,/,
    );
    expect(
      await logoDataUrl("k", storage(jpeg(800, 600), "image/jpeg")),
    ).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("leaves out a logo over 1024px on a side, which would blow up memory", async () => {
    expect(
      await logoDataUrl("k", storage(png(8000, 8000), "image/png")),
    ).toBeNull();
    expect(
      await logoDataUrl("k", storage(jpeg(4000, 300), "image/jpeg")),
    ).toBeNull();
  });

  it("isn't fooled by a small PNG header inside a big JPEG", async () => {
    const bytes = new Uint8Array(60);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 0xffd8);
    // A comment holding "IHDR" and 10x10 where a PNG has them.
    view.setUint16(2, 0xfffe);
    view.setUint16(4, 30);
    view.setUint32(12, 0x49484452);
    view.setUint32(16, 10);
    view.setUint32(20, 10);
    // The real frame: 9000x9000.
    view.setUint16(34, 0xffc0);
    view.setUint16(36, 17);
    view.setUint16(39, 9000);
    view.setUint16(41, 9000);
    expect(await logoDataUrl("k", storage(bytes, "image/jpeg"))).toBeNull();
  });

  it("leaves out WebP, unreadable images, missing keys and storage errors", async () => {
    expect(
      await logoDataUrl("k", storage(png(10, 10), "image/webp")),
    ).toBeNull();
    expect(
      await logoDataUrl("k", storage(new Uint8Array(4), "image/png")),
    ).toBeNull();
    expect(
      await logoDataUrl(null, storage(png(10, 10), "image/png")),
    ).toBeNull();
    const down: ObjectStorage = {
      ...storage(png(10, 10), "image/png"),
      get: async () => {
        throw new Error("down");
      },
    };
    expect(await logoDataUrl("k", down)).toBeUndefined();
  });
});

describe("cardWhen", () => {
  const tz = "America/New_York";
  it("shortens a multi-day event to its days", () => {
    expect(
      cardWhen({
        startsAt: new Date("2027-01-05T05:00:00Z"),
        endsAt: new Date("2027-03-01T04:59:00Z"),
        timezone: tz,
      }),
    ).toBe("Jan 5 – Feb 28, 2027");
    expect(
      cardWhen({
        startsAt: new Date("2026-12-28T17:00:00Z"),
        endsAt: new Date("2027-01-03T17:00:00Z"),
        timezone: tz,
      }),
    ).toBe("Dec 28, 2026 – Jan 3, 2027");
  });

  it("keeps the full line for a one-day event, and nothing with no dates", () => {
    expect(
      cardWhen({
        startsAt: new Date("2027-01-10T23:00:00Z"),
        endsAt: new Date("2027-01-11T02:00:00Z"),
        timezone: tz,
      }),
    ).toBe("Sun, Jan 10, 2027 · 6:00 PM – 9:00 PM EST");
    expect(cardWhen({ startsAt: null, endsAt: null, timezone: tz })).toBeNull();
  });
});

describe("eventCard", () => {
  it("shows the org unless the organizer hides the host", () => {
    expect(JSON.stringify(eventCard(event(), null))).toContain("by Club");
    expect(
      JSON.stringify(
        eventCard(
          event({ theme: { ...DEFAULT_THEME, showHost: false } }),
          null,
        ),
      ),
    ).not.toContain("by Club");
  });
});

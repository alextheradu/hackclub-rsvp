import { randomBytes } from "node:crypto";
import { q, sql } from "@/lib/db";
import { canManageEvent } from "@/lib/events";
import type { ObjectStorage } from "@/lib/r2";

// Event logos and custom fonts: the two files an organizer can upload.
export const LOGO_MAX_BYTES = 512 * 1024;
// Server Actions take 1 MB bodies, so this leaves room for the form around it.
export const FONT_MAX_BYTES = 800 * 1024;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

function has(bytes: Uint8Array, magic: number[], offset = 0): boolean {
  return magic.every((byte, i) => bytes[offset + i] === byte);
}

export type LogoCheck =
  | {
      ok: true;
      mime: "image/png" | "image/jpeg" | "image/webp";
      ext: "png" | "jpg" | "webp";
    }
  | { ok: false; reason: "empty" | "too_big" | "type" };

// Decides the type from the file's first bytes, never from its name or the
// Content-Type the browser sent: both are the uploader's to fake. No SVG,
// which can carry scripts, and no GIF.
export function checkLogo(bytes: Uint8Array): LogoCheck {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  if (bytes.length > LOGO_MAX_BYTES) return { ok: false, reason: "too_big" };
  if (has(bytes, PNG)) return { ok: true, mime: "image/png", ext: "png" };
  if (has(bytes, JPEG)) return { ok: true, mime: "image/jpeg", ext: "jpg" };
  if (has(bytes, RIFF) && has(bytes, WEBP, 8)) {
    return { ok: true, mime: "image/webp", ext: "webp" };
  }
  return { ok: false, reason: "type" };
}

const FONT_TYPES = [
  { magic: [0x77, 0x4f, 0x46, 0x32], mime: "font/woff2", ext: "woff2" },
  { magic: [0x77, 0x4f, 0x46, 0x46], mime: "font/woff", ext: "woff" },
  { magic: [0x4f, 0x54, 0x54, 0x4f], mime: "font/otf", ext: "otf" },
  { magic: [0x00, 0x01, 0x00, 0x00], mime: "font/ttf", ext: "ttf" },
  { magic: [0x74, 0x72, 0x75, 0x65], mime: "font/ttf", ext: "ttf" },
] as const;

export type FontCheck =
  | {
      ok: true;
      mime: (typeof FONT_TYPES)[number]["mime"];
      ext: (typeof FONT_TYPES)[number]["ext"];
    }
  | { ok: false; reason: "empty" | "too_big" | "type" };

// WOFF2, WOFF, OpenType or TrueType, again by the file's first bytes.
export function checkFont(bytes: Uint8Array): FontCheck {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  if (bytes.length > FONT_MAX_BYTES) return { ok: false, reason: "too_big" };
  const type = FONT_TYPES.find((t) => has(bytes, [...t.magic]));
  return type
    ? { ok: true, mime: type.mime, ext: type.ext }
    : { ok: false, reason: "type" };
}

type Asset = "logo" | "font";
const FOLDER: Record<Asset, string> = { logo: "logos", font: "fonts" };

export type SetAssetResult =
  | { ok: true; key: string }
  | {
      ok: false;
      reason: "empty" | "too_big" | "type" | "not_member" | "storage";
    };
export type SetLogoResult = SetAssetResult;

// The old object is removed only after the event points at the new one, and
// a failed removal is ignored: a stray file costs nothing, a missing logo
// shows.
export async function discardLogo(
  storage: ObjectStorage | null,
  key: string | null,
) {
  if (!key || !storage) return;
  try {
    await storage.delete(key);
  } catch (error) {
    console.warn(
      "upload: old object not deleted:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

async function setAsset(
  asset: Asset,
  checked: LogoCheck | FontCheck,
  userId: number,
  eventId: number,
  bytes: Uint8Array,
  storage: ObjectStorage,
): Promise<SetAssetResult> {
  if (!checked.ok) return checked;
  if (!(await canManageEvent(userId, eventId))) {
    return { ok: false, reason: "not_member" };
  }

  const key = `${FOLDER[asset]}/${eventId}/${randomBytes(8).toString("hex")}.${checked.ext}`;
  try {
    await storage.put(key, bytes, checked.mime);
  } catch (error) {
    console.error(
      `${asset}: upload failed:`,
      error instanceof Error ? error.message : "unknown error",
    );
    return { ok: false, reason: "storage" };
  }
  await discardLogo(storage, await swapKey(asset, eventId, key));
  return { ok: true, key };
}

// False when the user isn't in the event's org.
async function removeAsset(
  asset: Asset,
  userId: number,
  eventId: number,
  storage: ObjectStorage,
): Promise<boolean> {
  if (!(await canManageEvent(userId, eventId))) return false;
  await discardLogo(storage, await swapKey(asset, eventId, null));
  return true;
}

export const setEventLogo = (
  userId: number,
  eventId: number,
  bytes: Uint8Array,
  storage: ObjectStorage,
) => setAsset("logo", checkLogo(bytes), userId, eventId, bytes, storage);

export const setEventFont = (
  userId: number,
  eventId: number,
  bytes: Uint8Array,
  storage: ObjectStorage,
) => setAsset("font", checkFont(bytes), userId, eventId, bytes, storage);

export const removeEventLogo = (
  userId: number,
  eventId: number,
  storage: ObjectStorage,
) => removeAsset("logo", userId, eventId, storage);

export const removeEventFont = (
  userId: number,
  eventId: number,
  storage: ObjectStorage,
) => removeAsset("font", userId, eventId, storage);

// Sets the event's logo or font key and returns the one it replaced.
async function swapKey(
  asset: Asset,
  eventId: number,
  key: string | null,
): Promise<string | null> {
  const row = await q().maybe<{ old_key: string | null }>(sql`
    UPDATE events e SET
      logo_key = CASE WHEN ${asset}::text = 'logo' THEN ${key}::text ELSE e.logo_key END,
      font_key = CASE WHEN ${asset}::text = 'font' THEN ${key}::text ELSE e.font_key END
    FROM (SELECT id, logo_key, font_key FROM events
          WHERE id = ${eventId} FOR UPDATE) old
    WHERE e.id = old.id
    RETURNING CASE WHEN ${asset}::text = 'logo' THEN old.logo_key
                   ELSE old.font_key END AS old_key`);
  return row?.old_key ?? null;
}

const LOGO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};
const FONT_MIME: Record<string, string> = Object.fromEntries(
  FONT_TYPES.map((t) => [t.ext, t.mime]),
);
const NO_STORE = { "Cache-Control": "no-store" };

// Serves one stored file. `key` is the event's current key for it, and `file`
// the last part of that key as it appears in the URL; anything else 404s
// before storage is read, so a removed or replaced file stops resolving.
async function assetResponse(
  key: string | null,
  expected: string,
  mime: string | undefined,
  storage: ObjectStorage | null,
  headers: Record<string, string> = {},
): Promise<Response> {
  const notFound = () =>
    new Response("Not found", { status: 404, headers: NO_STORE });
  if (!storage || !mime || !key || key !== expected) return notFound();

  let object;
  try {
    object = await storage.get(key);
  } catch (error) {
    console.error(
      "upload: read failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return new Response("Storage unavailable", {
      status: 503,
      headers: NO_STORE,
    });
  }
  if (!object) return notFound();
  return new Response(object.bytes as BodyInit, {
    headers: {
      // From the key's extension, which the upload check chose.
      "Content-Type": mime,
      // The URL changes with every upload, so browsers may keep it for good.
      // Cloudflare's edge keeps it a day, so a removed file is gone from the
      // edge by the next day.
      "Cache-Control": "public, max-age=31536000, s-maxage=86400, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      ...headers,
    },
  });
}

const ext = (file: string) => file.split(".").pop() ?? "";

// /logo/<file>, e.g. ab12cd34ef56ab78.png.
export function logoResponse(
  event: { id: number; logoKey: string | null },
  file: string,
  storage: ObjectStorage | null,
): Promise<Response> {
  return assetResponse(
    event.logoKey,
    `logos/${event.id}/${file}`,
    LOGO_MIME[ext(file)],
    storage,
  );
}

// /font/<file>. Browsers only use a font from another origin (the event's
// subdomain loading it from the root domain) when it allows any origin.
export function fontResponse(
  event: { id: number; fontKey: string | null },
  file: string,
  storage: ObjectStorage | null,
): Promise<Response> {
  return assetResponse(
    event.fontKey,
    `fonts/${event.id}/${file}`,
    FONT_MIME[ext(file)],
    storage,
    { "Access-Control-Allow-Origin": "*" },
  );
}

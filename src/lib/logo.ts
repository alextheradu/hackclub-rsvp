import { randomBytes } from "node:crypto";
import { q, sql } from "@/lib/db";
import { canManageEvent } from "@/lib/events";
import type { ObjectStorage } from "@/lib/r2";

export const LOGO_MAX_BYTES = 512 * 1024;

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

export type SetLogoResult =
  | { ok: true; key: string }
  | {
      ok: false;
      reason: "empty" | "too_big" | "type" | "not_member" | "storage";
    };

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
      "logo: old object not deleted:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

export async function setEventLogo(
  userId: number,
  eventId: number,
  bytes: Uint8Array,
  storage: ObjectStorage,
): Promise<SetLogoResult> {
  const checked = checkLogo(bytes);
  if (!checked.ok) return checked;
  if (!(await canManageEvent(userId, eventId))) {
    return { ok: false, reason: "not_member" };
  }

  const key = `logos/${eventId}/${randomBytes(8).toString("hex")}.${checked.ext}`;
  try {
    await storage.put(key, bytes, checked.mime);
  } catch (error) {
    console.error(
      "logo: upload failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return { ok: false, reason: "storage" };
  }
  await discardLogo(storage, await swapLogoKey(eventId, key));
  return { ok: true, key };
}

// False when the user isn't in the event's org.
export async function removeEventLogo(
  userId: number,
  eventId: number,
  storage: ObjectStorage,
): Promise<boolean> {
  if (!(await canManageEvent(userId, eventId))) return false;
  await discardLogo(storage, await swapLogoKey(eventId, null));
  return true;
}

// Sets the event's logo key and returns the one it replaced.
async function swapLogoKey(
  eventId: number,
  key: string | null,
): Promise<string | null> {
  const row = await q().maybe<{ logo_key: string | null }>(sql`
    UPDATE events e SET logo_key = ${key}
    FROM (SELECT id, logo_key FROM events WHERE id = ${eventId} FOR UPDATE) old
    WHERE e.id = old.id
    RETURNING old.logo_key`);
  return row?.logo_key ?? null;
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};
const NO_STORE = { "Cache-Control": "no-store" };

// Serves /logo/<file>, where <file> is the last part of the event's logo key
// (e.g. ab12cd34ef56ab78.png). Only the current logo resolves, so a removed
// or replaced one stops being served.
export async function logoResponse(
  event: { id: number; logoKey: string | null },
  file: string,
  storage: ObjectStorage | null,
): Promise<Response> {
  const notFound = () =>
    new Response("Not found", { status: 404, headers: NO_STORE });
  const mime = MIME[file.split(".").pop() ?? ""];
  if (!storage || !mime || event.logoKey !== `logos/${event.id}/${file}`) {
    return notFound();
  }

  let object;
  try {
    object = await storage.get(event.logoKey);
  } catch (error) {
    console.error(
      "logo: read failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return new Response("Storage unavailable", {
      status: 502,
      headers: NO_STORE,
    });
  }
  if (!object) return notFound();
  return new Response(object.bytes as BodyInit, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "public, max-age=31536000, s-maxage=86400, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

// Event logos. Kept small: a logo is shown at a few dozen pixels.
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

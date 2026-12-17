import { describe, expect, it } from "vitest";
import { checkLogo, LOGO_MAX_BYTES } from "@/lib/logo";

const bytes = (...head: number[]) => Uint8Array.from([...head, 0, 0, 0, 0]);
const text = (s: string) => new TextEncoder().encode(s);

describe("checkLogo", () => {
  it("recognizes PNG, JPEG and WebP by their first bytes", () => {
    expect(
      checkLogo(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)),
    ).toEqual({
      ok: true,
      mime: "image/png",
      ext: "png",
    });
    expect(checkLogo(bytes(0xff, 0xd8, 0xff, 0xe0))).toMatchObject({
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(checkLogo(text("RIFF\x24\x00\x00\x00WEBPVP8 "))).toMatchObject({
      mime: "image/webp",
      ext: "webp",
    });
  });

  it("rejects SVG, GIF, HTML and other RIFF files", () => {
    for (const file of [
      text(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ),
      text("GIF89a...."),
      text("<!doctype html><script>alert(1)</script>"),
      text("RIFF\x24\x00\x00\x00WAVEfmt "),
      bytes(0x89, 0x50, 0x4e), // A truncated PNG signature.
    ]) {
      expect(checkLogo(file)).toEqual({ ok: false, reason: "type" });
    }
  });

  it("rejects empty and oversized files", () => {
    expect(checkLogo(new Uint8Array())).toEqual({ ok: false, reason: "empty" });
    const big = new Uint8Array(LOGO_MAX_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(checkLogo(big)).toEqual({ ok: false, reason: "too_big" });
    expect(checkLogo(big.subarray(0, LOGO_MAX_BYTES)).ok).toBe(true);
  });
});

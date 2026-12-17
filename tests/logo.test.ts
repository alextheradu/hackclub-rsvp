import { describe, expect, it } from "vitest";
import { checkLogo, LOGO_MAX_BYTES, logoResponse } from "@/lib/logo";
import type { ObjectStorage } from "@/lib/r2";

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

describe("logoResponse", () => {
  const event = { id: 12, logoKey: "logos/12/ab12cd34ef56ab78.png" };
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
  const storage = (get: ObjectStorage["get"]): ObjectStorage => ({
    get,
    put: async () => {},
    delete: async () => {},
  });
  // What storage says the type is must not matter.
  const holding = storage(async () => ({
    bytes: png,
    contentType: "text/html",
  }));

  it("serves the current logo with a fixed type and safe, cacheable headers", async () => {
    const res = await logoResponse(event, "ab12cd34ef56ab78.png", holding);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, s-maxage=86400, immutable",
    );
  });

  it("404s, uncached and without reading storage, for anything but the current logo", async () => {
    let reads = 0;
    const counting = storage(async () => {
      reads++;
      return { bytes: png, contentType: "image/png" };
    });
    for (const [ev, file] of [
      [event, "0000000000000000.png"], // A replaced logo.
      [event, "../13/ab12cd34ef56ab78.png"],
      [{ id: 12, logoKey: null }, "ab12cd34ef56ab78.png"],
      [{ id: 12, logoKey: "logos/12/x.svg" }, "x.svg"],
    ] as const) {
      const res = await logoResponse(ev, file, counting);
      expect(res.status, file).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(reads).toBe(0);
    // R2 not configured.
    expect(
      (await logoResponse(event, "ab12cd34ef56ab78.png", null)).status,
    ).toBe(404);
  });

  it("404s when the file is gone and 502s when storage is down", async () => {
    const file = "ab12cd34ef56ab78.png";
    expect(
      (
        await logoResponse(
          event,
          file,
          storage(async () => null),
        )
      ).status,
    ).toBe(404);
    const down = storage(async () => {
      throw new Error("r2: get failed with 500");
    });
    const res = await logoResponse(event, file, down);
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

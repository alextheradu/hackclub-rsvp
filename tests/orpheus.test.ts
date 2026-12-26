import { describe, expect, it } from "vitest";
import { relief } from "@/app/_landing/orpheus";

const SIZE = 250;

// A white square with a red top half and a dark outline, on nothing.
function drawing(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 50; y < 200; y++) {
    for (let x = 50; x < 200; x++) {
      const edge = x < 54 || x > 195 || y < 54 || y > 195;
      const color = edge
        ? [40, 35, 70]
        : y < 120
          ? [236, 55, 80]
          : [255, 255, 255];
      pixels.set([...color, 255], (y * SIZE + x) * 4);
    }
  }
  return pixels;
}

describe("relief", () => {
  const { kind, h } = relief(drawing());
  const at = (x: number, y: number) => y * SIZE + x;

  it("tells the cap, the face, the outline and the background apart", () => {
    expect(kind[at(10, 10)]).toBe(0);
    expect(kind[at(125, 160)]).toBe(1);
    expect(kind[at(125, 80)]).toBe(2);
    expect(kind[at(51, 125)]).toBe(3);
  });

  it("is flat outside and rises toward the middle", () => {
    expect(h[at(10, 10)]).toBe(0);
    expect(h[at(70, 125)]).toBeGreaterThan(0);
    expect(h[at(125, 125)]).toBeGreaterThan(h[at(70, 125)]);
  });
});

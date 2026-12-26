// The order in which marks light up as it gets brighter, 8 by 8, 0 to 1.
const ORDER = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36,
  14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23,
  61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);
export const dither = (row: number, col: number) =>
  ORDER[(row % 8) * 8 + (col % 8)];

type Box = { x: number; y: number; w: number; h: number };

// Draws a word as big as it fits in a box, out of sight, and returns a function
// that says whether a place is inside a letter.
export function letters(
  word: string,
  font: string,
  box: Box,
  cell: number,
  centered: boolean,
): (px: number, py: number) => boolean {
  const paper = document.createElement("canvas");
  const u = 2 / cell;
  paper.width = Math.ceil((box.x + box.w) * u) + 2;
  paper.height = Math.ceil((box.y + box.h) * u) + 2;
  const g = paper.getContext("2d", { willReadFrequently: true })!;
  const set = (px: number) => {
    g.font = `900 ${px}px ${font}`;
    g.letterSpacing = `${px / 50}px`;
    const m = g.measureText(word);
    return {
      start: m.actualBoundingBoxLeft,
      wide: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
      tall: m.actualBoundingBoxAscent,
    };
  };
  g.setTransform(u, 0, 0, u, 0, 0);
  const trial = set(100);
  const m = set(100 * Math.min(box.w / trial.wide, box.h / trial.tall));
  g.fillText(
    word,
    box.x + m.start + (centered ? (box.w - m.wide) / 2 : 0),
    box.y + (box.h + m.tall) / 2,
  );
  const { data, width, height } = g.getImageData(
    0,
    0,
    paper.width,
    paper.height,
  );
  return (px, py) => {
    const col = (px * u) | 0,
      row = (py * u) | 0;
    if (col < 0 || row < 0 || col >= width - 1 || row >= height - 1)
      return false;
    const a = (row * width + col) * 4 + 3;
    const b = a + width * 4;
    return data[a] + data[a + 4] + data[b] + data[b + 4] > 470;
  };
}

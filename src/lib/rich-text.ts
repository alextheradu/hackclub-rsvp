export type Inline = { text: string; href?: string };

// Brackets count only in pairs, so "(see https://a.com)" leaves its ")" out
// but ".../Orpheus_(dog)" keeps it. The last character can't be punctuation.
const LINK =
  /https?:\/\/(?:\([^\s<>"“”()]*\)|[^\s<>"“”()])*(?:\([^\s<>"“”()]*\)|[^\s<>"“”().,;:!?'’*\]])/gi;

// Splits a line of someone's text into plain parts and http(s) links. The
// result is data for React to render, never HTML.
export function splitLinks(line: string): Inline[] {
  const parts: Inline[] = [];
  let at = 0;
  for (const match of line.matchAll(LINK)) {
    if (match.index > at) parts.push({ text: line.slice(at, match.index) });
    parts.push({ text: match[0], href: match[0] });
    at = match.index + match[0].length;
  }
  if (at < line.length) parts.push({ text: line.slice(at) });
  return parts;
}

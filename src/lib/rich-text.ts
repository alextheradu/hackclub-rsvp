export type Inline = { text: string; href?: string; bold?: true };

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

// **text** on one line, with no space just inside the stars.
const BOLD = /\*\*([^\s*](?:[^\n*]*[^\s*])?)\*\*/g;

// splitLinks, with **bold** too.
export function splitInline(text: string): Inline[] {
  // split() puts what BOLD captured at the odd places.
  return text
    .split(BOLD)
    .flatMap((piece, index) =>
      splitLinks(piece).map((part) =>
        index % 2 ? { ...part, bold: true as const } : part,
      ),
    );
}

// For places that show a description as plain text.
export function withoutBold(text: string): string {
  return text.replace(BOLD, "$1");
}

export type Block = { text: string } | { items: string[] };

// Splits a description into runs of text and lists, where a list is lines
// starting with "- ". Blank lines around a list are dropped.
export function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const line of text.split(/\r?\n/)) {
    const item = line.match(/^- +(\S.*)$/)?.[1];
    const last = blocks.at(-1);
    if (item !== undefined) {
      if (last && "items" in last) last.items.push(item);
      else blocks.push({ items: [item] });
    } else if (last && "text" in last) last.text += `\n${line}`;
    else blocks.push({ text: line });
  }
  return blocks
    .map((block) => ("text" in block ? { text: block.text.trim() } : block))
    .filter((block) => !("text" in block) || block.text);
}

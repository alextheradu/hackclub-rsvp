// Curated from the LDNOOBW and profane-words lists plus common slang. Words
// that are harmless in event copy (hardcore, domination, kickass, cocktail,
// Scunthorpe...) are left out on purpose: a false positive blocks a real
// organizer, a miss only costs an admin edit.

import {
  R,
  W,
} from "@/lib/moderation/internal/lexicon/data/v1/en/generated/do-not-open/terms";

const decode = (data: string): string[] => JSON.parse(atob(data));

// Whole words or phrases.
const WORDS = decode(W);
// Also caught inside longer words, so compounds and slugs like "xyz-show" are
// covered. Only roots with no innocent English words around them.
const ROOTS = decode(R);

// Each letter may repeat ("baaad" matches "bad"). Only for whole words:
// inside longer words it would flag "shiitake". A double letter is one piece
// ("s{2,}", not "s+s+"), or a long run of it takes quadratic time to reject.
function pattern(word: string): string {
  return word.replace(/(.)\1*/g, (run, c) =>
    c === " " ? " +" : `${c}{${run.length},}`,
  );
}

const WORD_RE = new RegExp(
  `(?:^| )(?:${[...WORDS, ...ROOTS].map(pattern).join("|")})(?= |$)`,
);
const ROOT_RE = new RegExp(ROOTS.join("|"));

const LEET: Record<string, string> = {
  "0": "o",
  "3": "e",
  "4": "a",
  "@": "a",
  "5": "s",
  $: "s",
  "7": "t",
  "+": "t",
  "8": "b",
  "9": "g",
};

// "1", "!" and "|" stand for either i or l, so the text is checked both ways.
function normalize(text: string, one: "i" | "l"): string {
  return (
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[0-9@$+!|]/g, (c) =>
        c === "1" || c === "!" || c === "|" ? one : (LEET[c] ?? c),
      )
      .replace(/[^a-z]+/g, " ")
      .trim()
      // "b a d" or "b.a.d": join runs of single letters into one word.
      .replace(/(?<=^| )(?:[a-z] ){2,}[a-z](?= |$)/g, (run) =>
        run.replace(/ /g, ""),
      )
  );
}

export function containsProfanity(text: string): boolean {
  return (["i", "l"] as const).some((one) => {
    const clean = normalize(text, one);
    return WORD_RE.test(clean) || ROOT_RE.test(clean);
  });
}

export const PROFANITY_MESSAGE =
  "Keep it clean: that contains a word we don't allow.";

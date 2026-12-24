import { describe, expect, it } from "vitest";
import {
  splitBlocks,
  splitInline,
  splitLinks,
  withoutBold,
} from "@/lib/rich-text";

const hrefs = (line: string) =>
  splitLinks(line).flatMap((part) => part.href ?? []);

describe("splitLinks", () => {
  it("splits a line into text and links", () => {
    expect(
      splitLinks("Rules: https://a.com/x?y=1#z and http://b.org too"),
    ).toEqual([
      { text: "Rules: " },
      { text: "https://a.com/x?y=1#z", href: "https://a.com/x?y=1#z" },
      { text: " and " },
      { text: "http://b.org", href: "http://b.org" },
      { text: " too" },
    ]);
    expect(splitLinks("no links")).toEqual([{ text: "no links" }]);
    expect(splitLinks("")).toEqual([]);
  });

  it("leaves the punctuation around a link out of it", () => {
    for (const line of [
      "See https://a.com/x.",
      "(https://a.com/x)",
      "[https://a.com/x], ok",
      "“https://a.com/x”",
      "**https://a.com/x**",
      "Really, https://a.com/x?!",
      "<https://a.com/x>",
    ]) {
      expect(hrefs(line)).toEqual(["https://a.com/x"]);
      expect(
        splitLinks(line)
          .map((part) => part.text)
          .join(""),
      ).toBe(line);
    }
  });

  it("keeps brackets that belong to the link", () => {
    const wiki = "https://en.wikipedia.org/wiki/Orpheus_(dog)";
    expect(hrefs(wiki)).toEqual([wiki]);
    expect(hrefs(`(see ${wiki}).`)).toEqual([wiki]);
  });

  it("links nothing but http and https", () => {
    for (const line of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "ftp://a.com",
      "//a.com",
      "a.com",
      "https://",
      "https://...",
    ]) {
      expect(splitLinks(line)).toEqual([{ text: line }]);
    }
  });
});

describe("splitInline", () => {
  it("marks **text** as bold, links inside it included", () => {
    expect(splitInline("Win **a hoodie**, see **https://a.com/x**!")).toEqual([
      { text: "Win " },
      { text: "a hoodie", bold: true },
      { text: ", see " },
      { text: "https://a.com/x", href: "https://a.com/x", bold: true },
      { text: "!" },
    ]);
  });

  it("leaves stars that aren't a pair around text alone", () => {
    for (const line of [
      "**open",
      "2 ** 3 ** 4",
      "****",
      "*one*",
      "**two\nlines**",
    ]) {
      expect(splitInline(line)).toEqual([{ text: line }]);
    }
  });
});

it("withoutBold drops only the stars that would have made bold", () => {
  expect(withoutBold("**Free** food, **2 ** 3")).toBe("Free food, **2 ** 3");
});

describe("splitBlocks", () => {
  it("gathers lines starting with a dash into lists", () => {
    expect(
      splitBlocks("Bring:\n\n- a laptop\n-  a charger\n\nSee you\n\nthere"),
    ).toEqual([
      { text: "Bring:" },
      { items: ["a laptop", "a charger"] },
      { text: "See you\n\nthere" },
    ]);
  });

  it("reads the line endings a browser form sends", () => {
    expect(splitBlocks("Bring:\r\n- a laptop\r\n- **snacks**\r\nBye")).toEqual([
      { text: "Bring:" },
      { items: ["a laptop", "**snacks**"] },
      { text: "Bye" },
    ]);
  });

  it("leaves other dashes alone", () => {
    const text = "-5 degrees\n--\n- \n9 - 5\n-no space";
    expect(splitBlocks(text)).toEqual([{ text }]);
    expect(splitBlocks("")).toEqual([]);
  });
});

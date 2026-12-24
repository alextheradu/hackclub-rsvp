import { describe, expect, it } from "vitest";
import { splitLinks } from "@/lib/rich-text";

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

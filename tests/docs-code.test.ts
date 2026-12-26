import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { paint } from "@/components/api/parts";

const html = (code: string) =>
  renderToStaticMarkup(createElement("pre", null, ...paint(code)));
// What each colored piece says, with the kind it was taken for.
const pieces = (code: string) =>
  [
    ...html(code).matchAll(
      /<span class="[^"]*?(comment|key|string|word)[^"]*">(.*?)<\/span>/g,
    ),
  ].map(([, kind, text]) => [kind, text.replaceAll("&quot;", '"')]);

describe("paint", () => {
  it("never changes the code itself", () => {
    const code = `curl -H "Authorization: Bearer $KEY" \\\n  https://hackclub.rsvp/api/v1 // not a comment in the address`;
    const text = html(code)
      .replace(/<[^>]+>/g, "")
      .replaceAll("&quot;", '"');
    expect(text).toBe(code);
  });

  it("tells keys, strings, fixed words and numbers apart", () => {
    expect(
      pieces(`{ "title": "Hack Night", "capacity": 40, "ends_at": null }`),
    ).toEqual([
      ["key", '"title"'],
      ["string", '"Hack Night"'],
      ["key", '"capacity"'],
      ["word", "40"],
      ["key", '"ends_at"'],
      ["word", "null"],
    ]);
  });

  it("does not take an address or a method for something else", () => {
    expect(pieces("fetch(https://hackclub.rsvp)")).toEqual([]);
    expect(pieces("Buffer.from(v1) // from here")).toEqual([
      ["comment", "// from here"],
    ]);
  });
});

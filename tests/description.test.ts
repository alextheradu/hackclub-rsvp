import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Description } from "@/app/e/[slug]/Description";

const html = (text: string) =>
  renderToStaticMarkup(createElement(Description, { text }));

it("links URLs without vouching for them, and keeps line breaks", () => {
  const out = html("Rules:\nhttps://a.com/x?y=1&z=2.\nBye");
  expect(out).toContain(
    '<a href="https://a.com/x?y=1&amp;z=2" rel="noopener noreferrer nofollow" target="_blank">https://a.com/x?y=1&amp;z=2</a>.\nBye',
  );
  expect(out).toContain("Rules:\n<a");
});

it("shows HTML and script links as plain text", () => {
  const out = html('<img src=x onerror="hi"> javascript:alert(1)');
  expect(out).toContain("&lt;img src=x");
  expect(out).not.toMatch(/<img|<a/);
});

it("shows **text** in bold", () => {
  expect(html("Win **a hoodie** or **https://a.com**")).toMatch(
    /Win <strong>a hoodie<\/strong> or <strong><a href="https:\/\/a\.com"[^>]*>https:\/\/a\.com<\/a><\/strong>/,
  );
});

it("shows dash lines as a list, with links and bold in them", () => {
  const out = html("Bring:\n- **a laptop**\n- https://a.com\nBye");
  expect(out).toMatch(
    /<p>Bring:<\/p><ul><li><strong>a laptop<\/strong><\/li><li><a [^>]*>https:\/\/a\.com<\/a><\/li><\/ul><p>Bye<\/p>/,
  );
});

it("only ever renders its own tags, and links only to http(s)", () => {
  const out = html(
    [
      "<script>alert(1)</script><svg onload=alert(1)><iframe src=//a.com>",
      "**<b onclick=x>** javascript:alert(1) data:text/html,<script> //a.com",
      '- https://a.com/"onmouseover="alert(1) vbscript:x',
      "- **javascript:alert(1)//https://a.com** HTTPS://A.COM/<img>",
    ].join("\n"),
  );
  const tags = [...out.matchAll(/<\/?([^\s>]+)/g)].map((match) => match[1]);
  const allowed = ["div", "p", "ul", "li", "strong", "a"];
  expect(tags.filter((tag) => !allowed.includes(tag))).toEqual([]);
  const hrefs = [...out.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
  expect(hrefs).toHaveLength(3);
  for (const href of hrefs) expect(href).toMatch(/^https?:\/\//i);
  expect(out).not.toMatch(/<[^>]*\son\w+=/);
});

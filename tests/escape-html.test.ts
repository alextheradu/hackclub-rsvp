import { expect, it } from "vitest";
import { escapeHtml } from "@/lib/escape-html";

it("escapes all html special characters", () => {
  expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
  );
});

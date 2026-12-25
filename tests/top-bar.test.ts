import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TopBar } from "@/app/dashboard/_components/TopBar";

const user = {
  id: 1,
  hcaId: "ident!ada",
  email: "ada@x.org",
  name: "Ada",
  avatarUrl: null,
  slackId: null,
  yswsEligible: null,
};

describe("TopBar account menu", () => {
  it("links to the person's RSVPs", () => {
    const out = renderToStaticMarkup(createElement(TopBar, { user }));
    expect(out).toContain('href="/dashboard/rsvps"');
    expect(out).toContain("Your RSVPs");
  });

  it("links to the docs and API keys", () => {
    const out = renderToStaticMarkup(createElement(TopBar, { user }));
    expect(out).toContain('href="/docs"');
    expect(out).toContain('href="/dashboard/api"');
  });

  it("has no menu when signed out", () => {
    const out = renderToStaticMarkup(createElement(TopBar, {}));
    expect(out).not.toContain("Your RSVPs");
  });
});

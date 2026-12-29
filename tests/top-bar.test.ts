import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TopBar } from "@/app/dashboard/_components/TopBar";

const user = {
  id: 1,
  hcaId: "ident!ada",
  email: "ada@x.org",
  emailVerified: true,
  name: "Ada",
  avatarUrl: null,
  slackId: null,
  yswsEligible: null,
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("TopBar account menu", () => {
  it("shows the admin link only for a verified admin email", () => {
    vi.stubEnv("ADMIN_EMAILS", "ada@x.org");
    const menu = (emailVerified: boolean) =>
      renderToStaticMarkup(
        createElement(TopBar, { user: { ...user, emailVerified } }),
      );
    expect(menu(true)).toContain('href="/admin"');
    expect(menu(false)).not.toContain('href="/admin"');
  });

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

  it("links to everyone's events beside the menu, also while it loads", () => {
    for (const props of [{ user }, {}]) {
      const out = renderToStaticMarkup(createElement(TopBar, props));
      expect(out).toMatch(/<a [^>]*href="\/events"[^>]*>Explore<\/a>/);
    }
  });

  it("has no menu when signed out", () => {
    const out = renderToStaticMarkup(createElement(TopBar, {}));
    expect(out).not.toContain("Your RSVPs");
  });
});

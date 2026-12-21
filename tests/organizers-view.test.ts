import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Organizers } from "@/app/dashboard/events/[slug]/settings/Organizers";

const html = (props: Partial<Parameters<typeof Organizers>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(Organizers, {
      slug: "hack-night",
      userId: 1,
      orgName: "Club",
      programTitle: "Remixed",
      organizers: [
        {
          userId: 1,
          name: "Ada",
          slackId: null,
          email: "ada@x.org",
          source: "org",
        },
        {
          userId: 2,
          name: "Pat",
          slackId: null,
          email: "pat@x.org",
          source: "program",
        },
        {
          userId: 3,
          name: null,
          slackId: null,
          email: "cy@x.org",
          source: "event",
        },
      ],
      invites: [{ id: 9, email: "new@school.org", createdAt: new Date() }],
      ...props,
    }),
  );

describe("Organizers", () => {
  it("lists everyone who can manage the event, with where their access comes from", () => {
    const out = html();
    expect(out).toContain("Ada");
    expect(out).toContain("From Club");
    expect(out).toContain("Pat");
    expect(out).toContain("From Remixed");
  });

  it("shows the email for someone with no name", () => {
    expect(html()).toContain("cy@x.org");
  });

  it("lists pending invites", () => {
    const out = html();
    expect(out).toContain("new@school.org");
    expect(out).toContain("Invited");
  });

  it("escapes names", () => {
    const out = html({
      organizers: [
        {
          userId: 1,
          name: "<b>x</b>",
          slackId: null,
          email: "a@x.org",
          source: "event",
        },
      ],
    });
    expect(out).not.toContain("<b>x</b>");
  });

  it("has an email field to add someone", () => {
    const out = html();
    expect(out).toMatch(
      /<input[^>]*type="email"[^>]*name="email"|<input[^>]*name="email"[^>]*type="email"/,
    );
    expect(out).toContain(">Add</button>");
  });

  it("has Remove only for people added to this event", () => {
    const out = html();
    expect(out).toContain('aria-label="Remove cy@x.org"');
    expect(out).not.toContain('aria-label="Remove Ada"');
    expect(out).not.toContain('aria-label="Remove Pat"');
  });

  it("has Leave instead of Remove on your own row", () => {
    const out = html({ userId: 3 });
    expect(out).toContain(">Leave</button>");
    expect(out).not.toContain(">Remove</button>");
  });

  it("has no Leave when your access comes from the org or program", () => {
    expect(html({ userId: 1 })).not.toContain(">Leave</button>");
    expect(html({ userId: 2 })).not.toContain(">Leave</button>");
  });

  it("has Cancel for a pending invite", () => {
    expect(html()).toContain(
      'aria-label="Cancel the invite for new@school.org"',
    );
    expect(html({ invites: [] })).not.toContain(">Cancel</button>");
  });
});

import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isAppHost, rewriteTarget } from "@/lib/hosts";

describe("rewriteTarget: slug.hackclub.rsvp", () => {
  it("serves the event page at the root of the subdomain", () => {
    expect(rewriteTarget("my-ysws.hackclub.rsvp", "/")).toBe("/e/my-ysws");
  });

  it("keeps the rest of the path", () => {
    expect(rewriteTarget("my-ysws.hackclub.rsvp", "/rsvp")).toBe(
      "/e/my-ysws/rsvp",
    );
    expect(rewriteTarget("my-ysws.hackclub.rsvp", "/calendar.ics")).toBe(
      "/e/my-ysws/calendar.ics",
    );
  });

  it("ignores case and a port", () => {
    expect(rewriteTarget("My-YSWS.HackClub.rsvp:443", "/")).toBe("/e/my-ysws");
  });

  it("serves a sub-RSVP and its calendar file under the program", () => {
    expect(rewriteTarget("my-ysws.hackclub.rsvp", "/kickoff")).toBe(
      "/e/my-ysws/kickoff",
    );
    expect(
      rewriteTarget("my-ysws.hackclub.rsvp", "/kickoff/calendar.ics"),
    ).toBe("/e/my-ysws/kickoff/calendar.ics");
  });

  it.each(["www", "origin", "domains", "events", "dev", "api", "admin"])(
    "leaves the reserved subdomain %s alone",
    (name) => {
      expect(rewriteTarget(`${name}.hackclub.rsvp`, "/")).toBeNull();
    },
  );

  it("leaves a subdomain that is not a valid slug alone", () => {
    expect(rewriteTarget("ab.hackclub.rsvp", "/")).toBeNull();
    expect(rewriteTarget("a_b_c.hackclub.rsvp", "/")).toBeNull();
  });

  it("leaves deeper subdomains alone", () => {
    expect(rewriteTarget("x.my-ysws.hackclub.rsvp", "/")).toBeNull();
  });
});

describe("rewriteTarget: events.hackclub.rsvp", () => {
  it("maps /<slug> to the event page", () => {
    expect(rewriteTarget("events.hackclub.rsvp", "/my-meetup")).toBe(
      "/e/my-meetup",
    );
  });

  it("keeps the rest of the path", () => {
    expect(rewriteTarget("events.hackclub.rsvp", "/my-meetup/rsvp")).toBe(
      "/e/my-meetup/rsvp",
    );
  });

  it("has nothing at the root or for an invalid or reserved first segment", () => {
    expect(rewriteTarget("events.hackclub.rsvp", "/")).toBeNull();
    expect(rewriteTarget("events.hackclub.rsvp", "/Bad_Name")).toBeNull();
    expect(rewriteTarget("events.hackclub.rsvp", "/login")).toBeNull();
  });
});

describe("rewriteTarget: hackclub.rsvp (apex, used for Slack unfurls)", () => {
  it("serves /<slug> as the event page", () => {
    expect(rewriteTarget("hackclub.rsvp", "/my-ysws")).toBe("/e/my-ysws");
  });

  it("serves /<slug>/<sub> as the sub-RSVP page", () => {
    expect(rewriteTarget("hackclub.rsvp", "/my-ysws/kickoff")).toBe(
      "/e/my-ysws/kickoff",
    );
    expect(
      rewriteTarget("hackclub.rsvp", "/my-ysws/kickoff/calendar.ics"),
    ).toBe("/e/my-ysws/kickoff/calendar.ics");
  });

  it("never touches the app's own routes", () => {
    for (const path of [
      "/",
      "/login",
      "/logout",
      "/lander",
      "/dashboard",
      "/dashboard/events/new",
      "/oauth/callback",
      "/e/my-ysws",
      "/api/slack/events",
    ]) {
      expect(rewriteTarget("hackclub.rsvp", path)).toBeNull();
    }
  });

  it("never touches static files", () => {
    // A folder in public/ would be read as an event with that slug.
    const files = readdirSync("public", { recursive: true, encoding: "utf8" });
    expect(files).toContain("hackclub-flag.svg");
    for (const file of files) {
      expect(rewriteTarget("hackclub.rsvp", `/${file}`), file).toBeNull();
    }
  });
});

describe("rewriteTarget: other app hosts", () => {
  it.each([
    ["localhost:3001"],
    ["xl6qqg42-3001.use.devtunnels.ms"],
    ["origin.hackclub.rsvp"],
    ["domains.hackclub.rsvp"],
  ])("leaves %s alone", (host) => {
    expect(rewriteTarget(host, "/anything")).toBeNull();
  });
});

describe("rewriteTarget: custom domains", () => {
  it("sends the root to the custom domain route", () => {
    expect(rewriteTarget("rsvp.theirysws.org", "/")).toBe(
      "/cd/rsvp.theirysws.org",
    );
  });

  it("keeps the rest of the path", () => {
    expect(rewriteTarget("rsvp.theirysws.org", "/calendar.ics")).toBe(
      "/cd/rsvp.theirysws.org/calendar.ics",
    );
  });

  it("ignores case and a port", () => {
    expect(rewriteTarget("RSVP.Theirysws.org:8080", "/")).toBe(
      "/cd/rsvp.theirysws.org",
    );
  });

  it("puts login and the dashboard out of reach", () => {
    expect(rewriteTarget("rsvp.theirysws.org", "/login")).toBe(
      "/cd/rsvp.theirysws.org/login",
    );
    expect(rewriteTarget("rsvp.theirysws.org", "/dashboard/events/new")).toBe(
      "/cd/rsvp.theirysws.org/dashboard/events/new",
    );
    expect(rewriteTarget("rsvp.theirysws.org", "/api/v1/events/x")).toBe(
      "/cd/rsvp.theirysws.org/api/v1/events/x",
    );
  });

  it.each([
    ["nothackclub.rsvp"],
    ["hackclub.rsvp.evil.com"],
    ["10.0.0.5:3000"],
  ])("treats lookalike host %s as a custom domain", (host) => {
    expect(rewriteTarget(host, "/")).toBe(`/cd/${host.split(":")[0]}`);
  });

  it.each([[""], ["evil.com/dashboard"], ["a b.org"], ["..%2f"], ["-x.org"]])(
    "sends malformed host %j to a host that never matches",
    (host) => {
      expect(rewriteTarget(host, "/x")).toBe("/cd/unknown/x");
    },
  );
});

describe("rewriteTarget: custom root domain", () => {
  const root = "dev.hackclub.rsvp";

  it("serves /slug on the custom root", () => {
    expect(rewriteTarget("dev.hackclub.rsvp", "/my-ysws", root)).toBe(
      "/e/my-ysws",
    );
  });

  it("serves subdomains of the custom root", () => {
    expect(rewriteTarget("my-ysws.dev.hackclub.rsvp", "/", root)).toBe(
      "/e/my-ysws",
    );
  });

  it("treats the production domain as a custom domain", () => {
    expect(rewriteTarget("hackclub.rsvp", "/my-ysws", root)).toBe(
      "/cd/hackclub.rsvp/my-ysws",
    );
  });
});

describe("isAppHost", () => {
  it.each([
    ["hackclub.rsvp"],
    ["HackClub.RSVP:443"],
    ["daydream.hackclub.rsvp"],
    ["events.hackclub.rsvp"],
    ["origin.hackclub.rsvp"],
    ["domains.hackclub.rsvp"],
    ["a.b.hackclub.rsvp"],
    ["localhost"],
    ["localhost:3001"],
    ["127.0.0.1:3000"],
    ["[::1]:3000"],
    ["xl6qqg42-3001.use.devtunnels.ms"],
  ])("%s serves the app", (host) => {
    expect(isAppHost(host)).toBe(true);
  });

  it.each([
    ["rsvp.theirysws.org"],
    ["rsvp.alexradu.co"],
    ["nothackclub.rsvp"],
    ["hackclub.rsvp.evil.com"],
    ["localhost.evil.com"],
    ["devtunnels.ms"],
    ["10.0.0.5:3000"],
    [""],
  ])("%s is a custom domain", (host) => {
    expect(isAppHost(host)).toBe(false);
  });

  it("follows a custom root domain", () => {
    expect(isAppHost("rsvp.example.com", "rsvp.example.com")).toBe(true);
    expect(isAppHost("a.rsvp.example.com", "rsvp.example.com")).toBe(true);
    expect(isAppHost("hackclub.rsvp", "rsvp.example.com")).toBe(false);
  });
});

describe("rewriteTarget: /cd is internal", () => {
  it.each([
    ["hackclub.rsvp"],
    ["events.hackclub.rsvp"],
    ["daydream.hackclub.rsvp"],
    ["origin.hackclub.rsvp"],
    ["localhost:3001"],
    ["xl6qqg42-3001.use.devtunnels.ms"],
  ])("404s a direct /cd request on %s", (host) => {
    expect(rewriteTarget(host, "/cd/rsvp.theirysws.org")).toBe("/cd/unknown");
    expect(rewriteTarget(host, "/cd/rsvp.theirysws.org/x")).toBe("/cd/unknown");
    expect(rewriteTarget(host, "/cd")).toBe("/cd/unknown");
  });

  it.each([
    ["/CD/rsvp.theirysws.org"],
    ["/%63d/rsvp.theirysws.org"],
    ["/c%64"],
  ])("catches the disguised path %s", (pathname) => {
    expect(rewriteTarget("hackclub.rsvp", pathname)).toBe("/cd/unknown");
  });

  it("leaves paths that only start with the same letters", () => {
    expect(rewriteTarget("localhost:3001", "/cdn/file.js")).toBeNull();
    expect(rewriteTarget("hackclub.rsvp", "/cds")).toBe("/e/cds");
    expect(rewriteTarget("localhost:3001", "/%E0%A4%A")).toBeNull();
  });

  it("nests a /cd path on a custom domain like any other path", () => {
    expect(rewriteTarget("rsvp.theirysws.org", "/cd/other.org")).toBe(
      "/cd/rsvp.theirysws.org/cd/other.org",
    );
  });
});

describe("logo paths", () => {
  it("reach the logo route from every kind of host", () => {
    const file = "/logo/ab12cd34ef56ab78.png";
    expect(
      rewriteTarget("hackclub.rsvp", `/my-ysws${file}`, "hackclub.rsvp"),
    ).toBe(`/e/my-ysws${file}`);
    expect(rewriteTarget("my-ysws.hackclub.rsvp", file, "hackclub.rsvp")).toBe(
      `/e/my-ysws${file}`,
    );
    expect(rewriteTarget("rsvp.theirysws.org", file, "hackclub.rsvp")).toBe(
      `/cd/rsvp.theirysws.org${file}`,
    );
  });
});

describe("health check", () => {
  it("is never rewritten, whatever Host the probe sends", () => {
    for (const host of [
      "hackclub.rsvp",
      "my-ysws.hackclub.rsvp",
      "rsvp.theirysws.org",
      "app:3000",
      "10.0.3.7:3000",
      "",
    ]) {
      expect(
        rewriteTarget(host, "/api/health", "hackclub.rsvp"),
        host,
      ).toBeNull();
    }
    // Only that exact path.
    expect(
      rewriteTarget("app:3000", "/api/health/x", "hackclub.rsvp"),
    ).not.toBeNull();
  });
});

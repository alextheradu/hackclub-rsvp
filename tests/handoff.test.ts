import { describe, expect, it } from "vitest";
import {
  continueUrl,
  customReturnTo,
  handoffNonce,
  handoffUrl,
  parseCustomReturnTo,
  signInUrl,
  signHandoff,
  verifyHandoff,
} from "@/lib/handoff";
import { signSession } from "@/lib/session";

const SECRET = "test-secret";
const HOST = "rsvp.theirysws.org";
const NONCE = "AAAAAAAAAAAAAAAAAAAAAA";
const TO = { host: HOST, nonce: NONCE };
const WHO = { uid: 42, v: 3 };
const NOW = 1_800_000_000_000;

describe("signHandoff / verifyHandoff", () => {
  it("round-trips the user id for the same host", () => {
    const token = signHandoff(WHO, TO, SECRET, NOW);
    expect(verifyHandoff(token, TO, SECRET, NOW + 1_000)).toEqual(WHO);
  });

  it("only works on the host it was made for", () => {
    const token = signHandoff(WHO, TO, SECRET, NOW);
    expect(verifyHandoff(token, { ...TO, host: "rsvp.otherysws.org" }, SECRET, NOW)).toBeNull();
  });

  it("only works in the browser it was made for", () => {
    const token = signHandoff(WHO, TO, SECRET, NOW);
    const other = { ...TO, nonce: "BBBBBBBBBBBBBBBBBBBBBB" };
    expect(verifyHandoff(token, other, SECRET, NOW)).toBeNull();
  });

  it("expires after 60 seconds", () => {
    const token = signHandoff(WHO, TO, SECRET, NOW);
    expect(verifyHandoff(token, TO, SECRET, NOW + 59_999)).toEqual(WHO);
    expect(verifyHandoff(token, TO, SECRET, NOW + 60_000)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const token = signHandoff(WHO, TO, "other-secret", NOW);
    expect(verifyHandoff(token, TO, SECRET, NOW)).toBeNull();
  });

  it("rejects a token whose user, version or expiry was changed", () => {
    const [, v, expiry, signature] = signHandoff(WHO, TO, SECRET, NOW).split(".");
    expect(
      verifyHandoff(`1.${v}.${expiry}.${signature}`, TO, SECRET, NOW),
    ).toBeNull();
    expect(
      verifyHandoff(`42.9.${expiry}.${signature}`, TO, SECRET, NOW),
    ).toBeNull();
    expect(
      verifyHandoff(`42.${v}.${NOW + 999_999}.${signature}`, TO, SECRET, NOW),
    ).toBeNull();
  });

  it("does not accept a session token as a handoff", () => {
    const session = signSession({ uid: 42, v: 0 }, SECRET, NOW);
    expect(verifyHandoff(session, TO, SECRET, NOW)).toBeNull();
  });

  it("rejects malformed tokens", () => {
    for (const bad of [
      "",
      "a.b",
      "a.b.c.d",
      "a.b.c.d.e",
      "0.0.9999999999999.x",
      "-1.0.9999999999999.x",
      "1.-1.9999999999999.x",
    ]) {
      expect(verifyHandoff(bad, TO, SECRET, NOW)).toBeNull();
    }
  });
});

describe("parseCustomReturnTo", () => {
  const back = (query: string, origin = `https://${HOST}`) =>
    parseCustomReturnTo(`${origin}/auth/handoff?${query}`);

  it("reads back what customReturnTo wrote", () => {
    const target = { ...TO, path: "/kickoff?x=1" };
    expect(parseCustomReturnTo(customReturnTo(target))).toEqual(target);
  });

  it("rejects relative, non-https, app-host and odd URLs", () => {
    const query = `next=/&nonce=${NONCE}`;
    expect(back(query)).not.toBeNull();
    for (const origin of [
      "",
      "http://rsvp.theirysws.org",
      "javascript:alert(1)//",
      "https://hackclub.rsvp",
      "https://my-ysws.hackclub.rsvp",
      "https://localhost",
      "https://user:pw@rsvp.theirysws.org",
      "https://rsvp.theirysws.org:8443",
      "https://",
    ]) {
      expect(back(query, origin), origin).toBeNull();
    }
    expect(parseCustomReturnTo(null)).toBeNull();
  });

  it("rejects a link that didn't start on the custom domain", () => {
    expect(parseCustomReturnTo(`https://${HOST}/`)).toBeNull();
    expect(back("next=/")).toBeNull();
    expect(back("next=/&nonce=short")).toBeNull();
  });

  it("falls back to / for a path that would leave the host", () => {
    expect(back(`next=//evil.com&nonce=${NONCE}`)?.path).toBe("/");
  });
});

describe("handoffNonce", () => {
  it("keeps a good one and replaces anything else", () => {
    expect(handoffNonce(NONCE)).toBe(NONCE);
    for (const bad of [undefined, "", "short", `${NONCE}\n`]) {
      expect(handoffNonce(bad)).toMatch(/^[\w-]{22}$/);
    }
    expect(handoffNonce(undefined)).not.toBe(handoffNonce(undefined));
  });
});

describe("continueUrl", () => {
  it("carries the whole target to the page that asks", () => {
    const target = { ...TO, path: "/kickoff" };
    const url = new URL(continueUrl(target), "https://hackclub.rsvp");
    expect(url.pathname).toBe("/login/continue");
    expect(parseCustomReturnTo(url.searchParams.get("returnTo"))).toEqual(
      target,
    );
  });
});

describe("handoffUrl", () => {
  it("points at the custom domain with a token for that host", () => {
    const url = new URL(
      handoffUrl({ ...TO, path: "/?a=b" }, WHO, SECRET, NOW),
    );
    expect(url.origin).toBe(`https://${HOST}`);
    expect(url.pathname).toBe("/auth/handoff");
    expect(url.searchParams.get("next")).toBe("/?a=b");
    expect(
      verifyHandoff(url.searchParams.get("token")!, TO, SECRET, NOW),
    ).toEqual(WHO);
  });
});

describe("signInUrl", () => {
  it("uses the local login page on the app's own hosts", () => {
    expect(signInUrl("hackclub.rsvp", "my-ysws", NONCE, "hackclub.rsvp")).toBe(
      "/login?returnTo=/e/my-ysws",
    );
    expect(signInUrl("localhost:3000", "my-ysws", NONCE, "hackclub.rsvp")).toBe(
      "/login?returnTo=/e/my-ysws",
    );
  });

  it("returns to a sub-RSVP's page after signing in", () => {
    expect(signInUrl("hackclub.rsvp", "my-ysws/kickoff", NONCE, "hackclub.rsvp")).toBe(
      "/login?returnTo=/e/my-ysws/kickoff",
    );
    expect(
      signInUrl("my-ysws.hackclub.rsvp", "my-ysws/kickoff", NONCE, "hackclub.rsvp"),
    ).toBe("https://hackclub.rsvp/login?returnTo=/e/my-ysws/kickoff");
  });

  it("sends visitors on an event's own subdomain to the root domain's login", () => {
    // /login on my-ysws.hackclub.rsvp would be the event's path: a 404.
    expect(signInUrl("my-ysws.hackclub.rsvp", "my-ysws", NONCE, "hackclub.rsvp")).toBe(
      "https://hackclub.rsvp/login?returnTo=/e/my-ysws",
    );
  });

  it("brings a custom-domain visitor back to the sub-RSVP they were on", () => {
    const url = new URL(
      signInUrl("rsvp.theirysws.org", "my-ysws/kickoff", NONCE, "hackclub.rsvp"),
    );
    expect(parseCustomReturnTo(url.searchParams.get("returnTo"))).toEqual({
      ...TO,
      path: "/kickoff",
    });
  });

  it("keeps the link's ?ref through signing in", () => {
    const back = (host: string, page: string) => {
      const url = new URL(
        signInUrl(host, page, NONCE, "hackclub.rsvp"),
        "https://hackclub.rsvp",
      );
      const returnTo = url.searchParams.get("returnTo");
      return parseCustomReturnTo(returnTo)?.path ?? returnTo;
    };
    for (const host of ["hackclub.rsvp", "my-ysws.hackclub.rsvp"]) {
      expect(back(host, "my-ysws?ref=slack")).toBe("/e/my-ysws?ref=slack");
      expect(back(host, "my-ysws/kickoff?ref=slack")).toBe(
        "/e/my-ysws/kickoff?ref=slack",
      );
    }
    expect(back(HOST, "my-ysws?ref=slack")).toBe("/?ref=slack");
    expect(back(HOST, "my-ysws/kickoff?ref=slack")).toBe("/kickoff?ref=slack");
  });

  it("sends custom-domain visitors to hackclub.rsvp and back", () => {
    const url = new URL(
      signInUrl("RSVP.Theirysws.org", "my-ysws", NONCE, "hackclub.rsvp"),
    );
    expect(url.origin).toBe("https://hackclub.rsvp");
    expect(url.pathname).toBe("/login");
    expect(parseCustomReturnTo(url.searchParams.get("returnTo"))).toEqual({
      ...TO,
      path: "/",
    });
  });
});

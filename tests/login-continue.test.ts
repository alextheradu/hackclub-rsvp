import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/login/continue/route";
import { customReturnTo, verifyHandoff } from "@/lib/handoff";

const TO = { host: "rsvp.theirysws.org", nonce: "AAAAAAAAAAAAAAAAAAAAAA" };
const BACK = customReturnTo({ ...TO, path: "/kickoff" });
let signedIn = true;

vi.mock("@/lib/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/ratelimit")>()),
  hit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => (signedIn ? { id: 42 } : null),
}));
vi.mock("@/lib/users", () => ({ sessionVersion: async () => 3 }));
vi.mock("@/lib/domains", () => ({
  lookupActiveHost: async (host: string) =>
    host === "rsvp.theirysws.org" ? { eventId: 1, slug: "my-ysws" } : null,
}));
vi.mock("next/cache", () => ({ cacheLife: () => {} }));

const URL_ = "https://hackclub.rsvp/login/continue";
const ask = (returnTo: string) =>
  GET(new Request(`${URL_}?returnTo=${encodeURIComponent(returnTo)}`));
const agree = (returnTo: string) =>
  POST(
    new Request(URL_, {
      method: "POST",
      body: new URLSearchParams({ returnTo }),
    }),
  );

beforeEach(() => {
  signedIn = true;
  vi.stubEnv("SESSION_SECRET", "test-secret");
});

describe("/login/continue", () => {
  it("names the site and hands nothing over until they agree", async () => {
    const response = await ask(BACK);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    const html = await response.text();
    expect(html).toContain("Continue to rsvp.theirysws.org?");
    expect(html).not.toContain("token=");
  });

  it("sends them on with a token once they agree", async () => {
    const response = await agree(BACK);
    expect(response.status).toBe(303);
    const url = new URL(response.headers.get("location")!);
    expect(url.host).toBe(TO.host);
    expect(url.searchParams.get("next")).toBe("/kickoff");
    expect(
      verifyHandoff(url.searchParams.get("token")!, TO, "test-secret"),
    ).toEqual({ uid: 42, v: 3 });
  });

  it("gives a signed-out form post nothing", async () => {
    signedIn = false;
    expect((await agree(BACK)).headers.get("location")).toBe("/dashboard");
    await expect(ask(BACK)).rejects.toMatchObject({
      digest: expect.stringContaining("/login?returnTo="),
    });
  });

  it("refuses a domain that isn't an active custom domain", async () => {
    const other = customReturnTo({ ...TO, host: "evil.com", path: "/" });
    expect((await agree(other)).headers.get("location")).toBe("/dashboard");
    await expect(ask(other)).rejects.toMatchObject({
      digest: expect.stringContaining(";/dashboard;"),
    });
  });
});

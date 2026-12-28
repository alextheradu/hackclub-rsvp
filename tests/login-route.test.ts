import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/login/route";

const jar = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/ratelimit")>()),
  hit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => null }));
vi.mock("@/lib/host-cache", () => ({ activeCustomReturnTo: async () => null }));

const login = (headers: Record<string, string> = {}) =>
  GET(
    new Request("https://hackclub.rsvp/login?returnTo=/e/my-event", {
      headers: { host: "hackclub.rsvp", ...headers },
    }),
  );

beforeEach(() => {
  jar.clear();
  vi.stubEnv("HCA_CLIENT_ID", "client");
  vi.stubEnv("HCA_REDIRECT_URI", "https://hackclub.rsvp/oauth/callback");
});

describe("GET /login", () => {
  it("sends a browser to Hack Club Auth and remembers where it came from", async () => {
    // next/navigation's redirect() throws, with the target in its digest.
    await expect(login()).rejects.toMatchObject({
      digest: expect.stringContaining("https://auth.hackclub.com/"),
    });
    expect(jar.get("hca_return_to")).toBe("/e/my-event");
  });

  it("drops a session that no longer works, so the home page shows again", async () => {
    jar.set("rsvp_session", "ended-on-another-device");
    jar.set("session", "older");
    await expect(login()).rejects.toThrow();
    expect(jar.get("rsvp_session")).toBe("");
    expect(jar.has("session")).toBe(false);
  });

  it("answers Next's own background fetch with nothing instead of a redirect", async () => {
    const response = await login({ rsc: "1" });
    expect(response.status).toBe(204);
    expect(response.headers.get("location")).toBeNull();
    expect(jar.size).toBe(0);
  });
});

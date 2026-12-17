import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/oauth/callback/route";

const jar = new Map<string, string>();
let signedIn = false;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/ratelimit", async (original) => ({
  ...(await original<typeof import("@/lib/ratelimit")>()),
  hit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => (signedIn ? { id: 1 } : null),
}));

const callback = (query: string) =>
  GET(new Request(`https://hackclub.rsvp/oauth/callback?${query}`));

beforeEach(() => {
  jar.clear();
  signedIn = false;
  vi.stubEnv("SESSION_SECRET", "test-secret");
});

describe("GET /oauth/callback with a state that doesn't match", () => {
  it("offers a way back in instead of a dead end", async () => {
    jar.set("hca_state", "expected");
    const res = await callback("state=other&code=abc");
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain('href="/login"');
    expect(html).not.toContain("Invalid state");
    // The pending login is left alone, and nobody is signed in.
    expect(jar.get("hca_state")).toBe("expected");
    expect(jar.has("session")).toBe(false);
  });

  it("does the same with no state cookie at all", async () => {
    expect((await callback("state=other&code=abc")).status).toBe(400);
  });

  it("sends someone who is already signed in to the dashboard", async () => {
    signedIn = true;
    // next/navigation's redirect() throws; the digest carries the target.
    await expect(callback("state=other&code=abc")).rejects.toMatchObject({
      digest: expect.stringContaining(";/dashboard;"),
    });
    expect(jar.has("session")).toBe(false);
  });
});

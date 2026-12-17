import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/logout/route";

type Cleared = { value: string; maxAge?: number; domain?: string };
const cleared = new Map<string, Cleared>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string, opts?: Omit<Cleared, "value">) =>
      void cleared.set(name, { value, ...opts }),
    delete: (name: string) => void cleared.set(name, { value: "", maxAge: 0 }),
  }),
}));

const logout = (host: string) =>
  POST(
    new Request(`https://${host}/logout`, {
      method: "POST",
      headers: { host },
    }),
  );

beforeEach(() => {
  cleared.clear();
  vi.stubEnv("ROOT_DOMAIN", "hackclub.rsvp");
});

describe("POST /logout", () => {
  it("clears the shared cookie with the Domain it was set with", async () => {
    // next/navigation's redirect() throws.
    await expect(logout("my-ysws.hackclub.rsvp")).rejects.toThrow();
    expect(cleared.get("rsvp_session")).toEqual({
      value: "",
      path: "/",
      maxAge: 0,
      domain: "hackclub.rsvp",
    });
  });

  it("also clears a sign-in from before the cookie was shared", async () => {
    await expect(logout("hackclub.rsvp")).rejects.toThrow();
    expect(cleared.has("session")).toBe(true);
  });
});

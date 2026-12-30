import { describe, expect, it, vi } from "vitest";
import { askingSite, signInFromPopup, tellSite } from "@/lib/popup";

const popup = (search: string, opened = true, pathname = "/e/party") => ({
  location: { pathname, search, replace: vi.fn() },
  opener: opened ? { postMessage: vi.fn() } : null,
  close: vi.fn(),
});

describe("tellSite", () => {
  it("tells only the site that opened the window, then closes it", () => {
    const win = popup("?ref=x&from=https%3A%2F%2Fysws.example%2Fjoin%3Fa%3D1");
    tellSite("party", "confirmed", win);
    expect(win.opener?.postMessage.mock.calls).toEqual([
      [
        { type: "hackclub-rsvp", event: "party", status: "confirmed" },
        "https://ysws.example",
      ],
    ]);
    expect(win.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["no site", ""],
    ["any site at once", "?from=*"],
    ["not an address", "?from=ysws.example"],
    ["a script", "?from=javascript:alert(1)"],
    ["a broken address", "?from=https://"],
  ])("says nothing and stays open with %s", (_name, search) => {
    const win = popup(search);
    tellSite("party", "confirmed", win);
    expect(win.opener?.postMessage).not.toHaveBeenCalled();
    expect(win.close).not.toHaveBeenCalled();
  });

  it("stays open when no page opened it", () => {
    const win = popup("?from=https://ysws.example", false);
    tellSite("party", "waitlisted", win);
    expect(win.close).not.toHaveBeenCalled();
  });
});

describe("signInFromPopup", () => {
  it("goes to sign-in and comes back to this same address", () => {
    const search = "?ref=site&from=https%3A%2F%2Fysws.example";
    const win = popup(search, true, "/e/party/kickoff");
    signInFromPopup(win);
    const [[to]] = win.location.replace.mock.calls;
    const url = new URL(to, "https://hackclub.rsvp");
    expect(url.pathname).toBe("/login");
    expect([...url.searchParams]).toEqual([
      ["returnTo", `/e/party/kickoff${search}`],
    ]);
  });

  it.each([
    ["an ordinary visit", popup("")],
    ["a link nobody opened as a popup", popup("?from=https://a.com", false)],
    // A custom domain or an event's own subdomain has no /login.
    ["an address without /e/", popup("?from=https://a.com", true, "/")],
  ])("leaves %s alone", (_name, win) => {
    signInFromPopup(win);
    expect(win.location.replace).not.toHaveBeenCalled();
  });
});

describe("askingSite", () => {
  it("is the site a popup was opened from, and nothing anywhere else", () => {
    const from = "?from=https://ysws.example/join";
    expect(askingSite(popup(from))).toBe("https://ysws.example");
    expect(askingSite(popup(from, false))).toBeNull();
    expect(askingSite(popup(""))).toBeNull();
  });
});

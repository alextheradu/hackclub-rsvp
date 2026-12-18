import { describe, expect, it } from "vitest";
import { validateWebhookUrl } from "@/lib/webhooks";

const ROOT = "hackclub.rsvp";
const check = (url: string) => validateWebhookUrl(url, ROOT);

describe("validateWebhookUrl", () => {
  it("accepts public https URLs and normalizes them", () => {
    expect(check("  https://api.example.com/hooks/rsvp?x=1 ")).toEqual({
      ok: true,
      url: "https://api.example.com/hooks/rsvp?x=1",
    });
    expect(check("https://Example.org:443/hook#frag")).toEqual({
      ok: true,
      url: "https://example.org/hook",
    });
  });

  it("adds https:// when the scheme is left off", () => {
    expect(check("api.example.com/hooks/rsvp")).toEqual({
      ok: true,
      url: "https://api.example.com/hooks/rsvp",
    });
    expect(check("localhost/hook").ok).toBe(false);
    expect(check("example.com:8080/hook").ok).toBe(false);
  });

  it("requires https", () => {
    expect(check("http://example.com/hook")).toEqual({
      ok: false,
      reason: "https",
    });
    expect(check("ftp://example.com/hook").ok).toBe(false);
  });

  it("rejects junk, credentials and overlong URLs", () => {
    for (const url of [
      "",
      "not a url",
      "https://user:pass@example.com/hook",
      `https://example.com/${"a".repeat(2100)}`,
    ]) {
      expect(check(url)).toEqual({ ok: false, reason: "format" });
    }
  });

  it("rejects hosts that could reach inside a network", () => {
    for (const url of [
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://10.0.0.5/hook",
      "https://[::1]/hook",
      "https://169.254.169.254/latest",
      "https://printer.local/hook",
      "https://db.internal/hook",
      "https://intranet/hook",
      "https://example.com:8080/hook",
    ]) {
      expect(check(url), url).toEqual({ ok: false, reason: "host" });
    }
  });

  it("rejects our own hosts", () => {
    expect(check("https://hackclub.rsvp/api").ok).toBe(false);
    expect(check("https://my-event.hackclub.rsvp/").ok).toBe(false);
  });
});

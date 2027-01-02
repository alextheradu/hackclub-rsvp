import { describe, expect, it } from "vitest";
import {
  FEEDBACK_TOKEN_TTL_MS,
  signFeedbackToken,
  verifyFeedbackToken,
} from "@/lib/feedback-token";
import { signHandoff } from "@/lib/handoff";
import { signSession } from "@/lib/session";

const SECRET = "test-secret";
const NOW = 1_800_000_000_000;

describe("signFeedbackToken / verifyFeedbackToken", () => {
  it("round-trips the RSVP id", () => {
    const token = signFeedbackToken(42, SECRET, NOW);
    expect(verifyFeedbackToken(token, SECRET, NOW + 1_000)).toBe(42);
  });

  it("expires after 30 days", () => {
    const token = signFeedbackToken(42, SECRET, NOW);
    const end = NOW + FEEDBACK_TOKEN_TTL_MS;
    expect(verifyFeedbackToken(token, SECRET, end - 1)).toBe(42);
    expect(verifyFeedbackToken(token, SECRET, end)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const token = signFeedbackToken(42, "other-secret", NOW);
    expect(verifyFeedbackToken(token, SECRET, NOW)).toBeNull();
  });

  it("rejects a token whose RSVP id or expiry was changed", () => {
    const [, expiry, signature] = signFeedbackToken(42, SECRET, NOW).split(".");
    expect(
      verifyFeedbackToken(`43.${expiry}.${signature}`, SECRET, NOW),
    ).toBeNull();
    expect(
      verifyFeedbackToken(`42.${Number(expiry) + 1}.${signature}`, SECRET, NOW),
    ).toBeNull();
  });

  it("does not accept session or handoff tokens", () => {
    for (const other of [
      signSession({ uid: 42, v: 0 }, SECRET, NOW),
      signHandoff(
        { uid: 42, v: 0 },
        { host: "rsvp.theirysws.org", nonce: "n" },
        SECRET,
        NOW,
      ),
    ]) {
      expect(verifyFeedbackToken(other, SECRET, NOW)).toBeNull();
    }
  });

  it("rejects malformed tokens", () => {
    for (const bad of ["", "a.b", "a.b.c.d", "0.9999999999999.x", "-1.1.x"]) {
      expect(verifyFeedbackToken(bad, SECRET, NOW)).toBeNull();
    }
  });
});

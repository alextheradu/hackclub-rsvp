import { createHmac, timingSafeEqual } from "node:crypto";

export const FEEDBACK_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// The "feedback" prefix keeps these from ever verifying as a session or
// handoff token signed with the same secret.
function mac(secret: string, body: string): Buffer {
  return createHmac("sha256", secret).update(`feedback\n${body}`).digest();
}

// Lets whoever holds the link answer for this one RSVP, with no sign-in,
// for 30 days. It goes out in the post-event email.
export function signFeedbackToken(
  rsvpId: number,
  secret: string,
  now = Date.now(),
): string {
  const body = `${rsvpId}.${now + FEEDBACK_TOKEN_TTL_MS}`;
  return `${body}.${mac(secret, body).toString("base64url")}`;
}

export function verifyFeedbackToken(
  token: string,
  secret: string,
  now = Date.now(),
): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [idPart, expiry, signature] = parts;

  const rsvpId = Number(idPart);
  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(rsvpId) || rsvpId <= 0) return null;
  if (!Number.isFinite(expiresAt) || now >= expiresAt) return null;

  const expected = mac(secret, `${idPart}.${expiry}`);
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  return rsvpId;
}

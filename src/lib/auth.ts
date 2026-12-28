import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  verifySession,
} from "@/lib/session";
import { q, sql } from "./db";
import { hostnameOf, isAppHost } from "./hosts";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

export type CurrentUser = {
  id: number;
  hcaId: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  slackId: string | null;
  avatarUrl: string | null;
  yswsEligible: boolean | null;
};

export async function userFromSessionToken(
  token: string | undefined,
  secret: string,
  now = Date.now(),
  host: string | null = null,
): Promise<CurrentUser | null> {
  if (!token) return null;
  const session = verifySession(token, secret, now, host);
  if (!session) return null;
  const row = await q().maybe<{
    id: string;
    hca_id: string;
    email: string;
    email_verified: boolean | null;
    name: string | null;
    slack_id: string | null;
    avatar_url: string | null;
    ysws_eligible: boolean | null;
  }>(sql`
    SELECT id, hca_id, email, email_verified, COALESCE(slack_name, name) AS name, slack_id, avatar_url, ysws_eligible
    FROM users
    WHERE id = ${session.uid} AND banned_at IS NULL
      AND session_version = ${session.v ?? 0}`);
  if (!row) return null;
  return {
    id: Number(row.id),
    hcaId: row.hca_id,
    email: row.email,
    emailVerified: row.email_verified === true,
    name: row.name,
    slackId: row.slack_id,
    avatarUrl: row.avatar_url,
    yswsEligible: row.ysws_eligible,
  };
}

async function userFromCookies(
  host: string | null,
): Promise<CurrentUser | null> {
  const store = await cookies();
  await connection();
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const token =
    store.get(SESSION_COOKIE)?.value ?? store.get(LEGACY_SESSION_COOKIE)?.value;
  return userFromSessionToken(token, secret, Date.now(), host);
}

export const getCurrentUser = cache(() => userFromCookies(null));

// Who is looking at an event's public page, which can also be on its custom
// domain. A sign-in from there says nothing about who may use the dashboard,
// so only that page and its RSVP actions may ask this.
export const getVisitor = cache(async (): Promise<CurrentUser | null> => {
  const host = hostnameOf((await headers()).get("host") ?? "");
  return userFromCookies(isAppHost(host) ? null : host);
});

import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  verifySession,
} from "@/lib/session";
import { q, sql } from "./db";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

export type CurrentUser = {
  id: number;
  hcaId: string;
  email: string;
  name: string | null;
  slackId: string | null;
  avatarUrl: string | null;
  yswsEligible: boolean | null;
};

export async function userFromSessionToken(
  token: string | undefined,
  secret: string,
  now = Date.now(),
): Promise<CurrentUser | null> {
  if (!token) return null;
  const session = await verifySession(token, secret, now);
  if (!session) return null;
  const row = await q().maybe<{
    id: string;
    hca_id: string;
    email: string;
    name: string | null;
    slack_id: string | null;
    avatar_url: string | null;
    ysws_eligible: boolean | null;
  }>(sql`
    SELECT id, hca_id, email, COALESCE(slack_name, name) AS name, slack_id, avatar_url, ysws_eligible
    FROM users
    WHERE id = ${session.uid} AND banned_at IS NULL`);
  if (!row) return null;
  return {
    id: Number(row.id),
    hcaId: row.hca_id,
    email: row.email,
    name: row.name,
    slackId: row.slack_id,
    avatarUrl: row.avatar_url,
    yswsEligible: row.ysws_eligible,
  };
}

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const store = await cookies();
  await connection();
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const token =
    store.get(SESSION_COOKIE)?.value ?? store.get(LEGACY_SESSION_COOKIE)?.value;
  return userFromSessionToken(token, secret);
});

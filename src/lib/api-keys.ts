import { createHash, randomBytes } from "node:crypto";
import { q, sql, withTx } from "@/lib/db";

export const MAX_KEYS_PER_EVENT = 10;
export const KEY_NAME_MAX_LENGTH = 60;
const KEY_PREFIX = "rsvp_";
const KEY_FORMAT = /^rsvp_[A-Za-z0-9_-]{43}$/;
const SHOWN_PREFIX_LENGTH = KEY_PREFIX.length + 6;

export type ApiKeySummary = {
  id: number;
  name: string;
  prefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
};

export type CreateApiKeyResult =
  | { ok: true; id: number; key: string }
  | { ok: false; reason: "name" | "not_member" | "limit" };

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export async function createApiKey(
  userId: number,
  eventId: number,
  rawName: string,
): Promise<CreateApiKeyResult> {
  const name = rawName.trim();
  if (!name || name.length > KEY_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name" };
  }
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");

  return withTx(async (client) => {
    const db = q(client);
    // Locks the event so two concurrent creates can't both pass the limit.
    // Access is checked after the wait, in case that was their removal.
    await db.exec(sql`SELECT 1 FROM events WHERE id = ${eventId} FOR UPDATE`);
    const manages = await db.exec(sql`
      SELECT 1 FROM event_managers
      WHERE event_id = ${eventId} AND user_id = ${userId}`);
    if (!manages) return { ok: false as const, reason: "not_member" as const };

    const { live } = await db.one<{ live: number }>(sql`
      SELECT count(*)::int AS live FROM api_keys
      WHERE event_id = ${eventId} AND revoked_at IS NULL`);
    if (live >= MAX_KEYS_PER_EVENT) {
      return { ok: false as const, reason: "limit" as const };
    }

    const row = await db.one<{ id: string }>(sql`
      INSERT INTO api_keys (event_id, name, key_hash, prefix, created_by)
      VALUES (${eventId}, ${name}, ${hashKey(key)}, ${key.slice(0, SHOWN_PREFIX_LENGTH)}, ${userId})
      RETURNING id`);
    return { ok: true as const, id: Number(row.id), key };
  });
}

// Live keys only. Returns null to someone outside the event's org.
export async function listApiKeys(
  userId: number,
  eventId: number,
): Promise<ApiKeySummary[] | null> {
  const db = q();
  const isMember = await db.exec(sql`
    SELECT 1 FROM event_managers
    WHERE event_id = ${eventId} AND user_id = ${userId}`);
  if (!isMember) return null;

  const rows = await db.many<{
    id: string;
    name: string;
    prefix: string;
    created_at: Date;
    last_used_at: Date | null;
  }>(sql`
    SELECT id, name, prefix, created_at, last_used_at FROM api_keys
    WHERE event_id = ${eventId} AND revoked_at IS NULL
    ORDER BY created_at, id`);
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    prefix: row.prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  }));
}

export async function revokeApiKey(
  userId: number,
  eventId: number,
  keyId: number,
): Promise<boolean> {
  const rows = await q().exec(sql`
    UPDATE api_keys k SET revoked_at = now()
    WHERE k.id = ${keyId} AND k.event_id = ${eventId} AND k.revoked_at IS NULL
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = k.event_id AND m.user_id = ${userId})`);
  return rows > 0;
}

export type ApiKeyAuth = { keyId: number; eventId: number };

export async function authenticateApiKey(
  key: string,
): Promise<ApiKeyAuth | null> {
  if (!KEY_FORMAT.test(key)) return null;
  const db = q();
  const row = await db.maybe<{
    id: string;
    event_id: string;
    stale: boolean;
  }>(sql`
    SELECT id, event_id,
           (last_used_at IS NULL OR last_used_at < now() - interval '1 minute') AS stale
    FROM api_keys
    WHERE key_hash = ${hashKey(key)} AND revoked_at IS NULL`);
  if (!row) return null;
  // At most one write a minute per key, not one per request.
  if (row.stale) {
    await db.exec(
      sql`UPDATE api_keys SET last_used_at = now() WHERE id = ${row.id}`,
    );
  }
  return { keyId: Number(row.id), eventId: Number(row.event_id) };
}

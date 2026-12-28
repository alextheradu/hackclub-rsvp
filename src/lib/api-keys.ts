import { createHash, randomBytes } from "node:crypto";
import { q, sql, withTx } from "@/lib/db";

export const MAX_KEYS_PER_ACCOUNT = 10;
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

export type AccountKeySummary = ApiKeySummary & { readOnly: boolean };

export type CreateAccountKeyResult =
  | { ok: true; id: number; key: string }
  | { ok: false; reason: "name" | "limit" };

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

// A key that acts as this person on every event they manage.
export async function createAccountKey(
  userId: number,
  rawName: string,
  { readOnly }: { readOnly: boolean },
): Promise<CreateAccountKeyResult> {
  const name = rawName.trim();
  if (!name || name.length > KEY_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name" };
  }
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");

  return withTx(async (client) => {
    const db = q(client);
    // Locks the user so two concurrent creates can't both pass the limit.
    await db.exec(sql`SELECT 1 FROM users WHERE id = ${userId} FOR UPDATE`);
    const { live } = await db.one<{ live: number }>(sql`
      SELECT count(*)::int AS live FROM api_keys
      WHERE user_id = ${userId} AND revoked_at IS NULL`);
    if (live >= MAX_KEYS_PER_ACCOUNT) {
      return { ok: false as const, reason: "limit" as const };
    }

    const row = await db.one<{ id: string }>(sql`
      INSERT INTO api_keys (user_id, name, key_hash, prefix, created_by, read_only)
      VALUES (${userId}, ${name}, ${hashKey(key)}, ${key.slice(0, SHOWN_PREFIX_LENGTH)}, ${userId}, ${readOnly})
      RETURNING id`);
    return { ok: true as const, id: Number(row.id), key };
  });
}

type KeyRow = {
  id: string;
  name: string;
  prefix: string;
  created_at: Date;
  last_used_at: Date | null;
};

const toSummary = (row: KeyRow): ApiKeySummary => ({
  id: Number(row.id),
  name: row.name,
  prefix: row.prefix,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
});

export async function listAccountKeys(
  userId: number,
): Promise<AccountKeySummary[]> {
  const rows = await q().many<KeyRow & { read_only: boolean }>(sql`
    SELECT id, name, prefix, created_at, last_used_at, read_only FROM api_keys
    WHERE user_id = ${userId} AND revoked_at IS NULL
    ORDER BY created_at, id`);
  return rows.map((row) => ({ ...toSummary(row), readOnly: row.read_only }));
}

export async function revokeAccountKey(
  userId: number,
  keyId: number,
): Promise<boolean> {
  const rows = await q().exec(sql`
    UPDATE api_keys SET revoked_at = now()
    WHERE id = ${keyId} AND user_id = ${userId} AND revoked_at IS NULL`);
  return rows > 0;
}

// Keys that belong to one event, from before keys belonged to people. None are
// made any more, but the ones in use still work and can be revoked.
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

  const rows = await db.many<KeyRow>(sql`
    SELECT id, name, prefix, created_at, last_used_at FROM api_keys
    WHERE event_id = ${eventId} AND revoked_at IS NULL
    ORDER BY created_at, id`);
  return rows.map(toSummary);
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

// Whose key it is: one event's, or a person's, for every event they manage.
export type ApiKeyAuth = { keyId: number; readOnly: boolean } & (
  | { eventId: number; user: null }
  | {
      eventId: null;
      user: { id: number; name: string | null; email: string };
    }
);

export async function authenticateApiKey(
  key: string,
): Promise<ApiKeyAuth | null> {
  if (!KEY_FORMAT.test(key)) return null;
  const db = q();
  const row = await db.maybe<{
    id: string;
    event_id: string | null;
    user_id: string | null;
    name: string | null;
    email: string;
    read_only: boolean;
    stale: boolean;
  }>(sql`
    SELECT k.id, k.event_id, k.user_id, k.read_only,
           COALESCE(u.slack_name, u.name) AS name, u.email,
           (k.last_used_at IS NULL OR k.last_used_at < now() - interval '1 minute') AS stale
    FROM api_keys k
    -- An event's own key has no user_id, but goes with whoever made it.
    LEFT JOIN users u ON u.id = COALESCE(k.user_id, k.created_by)
    WHERE k.key_hash = ${hashKey(key)} AND k.revoked_at IS NULL
      AND u.banned_at IS NULL`);
  if (!row) return null;
  // At most one write a minute per key, not one per request.
  if (row.stale) {
    await db.exec(
      sql`UPDATE api_keys SET last_used_at = now() WHERE id = ${row.id}`,
    );
  }
  const base = { keyId: Number(row.id), readOnly: row.read_only };
  return row.user_id === null
    ? { ...base, eventId: Number(row.event_id), user: null }
    : {
        ...base,
        eventId: null,
        user: { id: Number(row.user_id), name: row.name, email: row.email },
      };
}

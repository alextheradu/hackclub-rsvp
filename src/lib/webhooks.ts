import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { parse } from "tldts";
import { getPool, q, sql, withTx } from "@/lib/db";
import { enqueue } from "@/lib/outbox";
import { rootDomain } from "@/lib/domain";
import { withHttps } from "@/lib/url";

export const MAX_WEBHOOKS_PER_EVENT = 3;
export const WEBHOOK_URL_MAX_LENGTH = 2048;
const SECRET_PREFIX = "whsec_";

export type WebhookUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: "format" | "https" | "host" };

// Static checks only. A public hostname can still resolve to a private
// address, so the sender checks the resolved IP again before each delivery.
export function validateWebhookUrl(
  raw: string,
  root: string = rootDomain(),
): WebhookUrlResult {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > WEBHOOK_URL_MAX_LENGTH) {
    return { ok: false, reason: "format" };
  }
  let url: URL;
  try {
    url = new URL(withHttps(trimmed));
  } catch {
    return { ok: false, reason: "format" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "https" };
  if (url.username || url.password) return { ok: false, reason: "format" };
  // Other ports would let a webhook probe services that aren't web servers.
  if (url.port && url.port !== "443") return { ok: false, reason: "host" };

  const host = url.hostname.replace(/\.$/, "");
  if (isIP(host.replace(/^\[(.*)\]$/, "$1"))) {
    return { ok: false, reason: "host" };
  }
  if (host === root || host.endsWith(`.${root}`)) {
    return { ok: false, reason: "host" };
  }
  // Needs a real public suffix: rules out localhost, .local, .internal and
  // bare names that only resolve inside a network.
  const parsed = parse(host);
  if (!parsed.isIcann || !parsed.domain) return { ok: false, reason: "host" };
  url.hash = "";
  return { ok: true, url: url.href };
}

export type WebhookSummary = { id: number; url: string; createdAt: Date };

export type CreateWebhookResult =
  | { ok: true; id: number; url: string; secret: string }
  | { ok: false; reason: "format" | "https" | "host" | "not_member" | "limit" };

export async function createWebhook(
  userId: number,
  eventId: number,
  rawUrl: string,
): Promise<CreateWebhookResult> {
  const checked = validateWebhookUrl(rawUrl);
  if (!checked.ok) return checked;
  const secret = SECRET_PREFIX + randomBytes(32).toString("base64url");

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
      SELECT count(*)::int AS live FROM webhook_endpoints
      WHERE event_id = ${eventId} AND revoked_at IS NULL`);
    if (live >= MAX_WEBHOOKS_PER_EVENT) {
      return { ok: false as const, reason: "limit" as const };
    }

    const row = await db.one<{ id: string }>(sql`
      INSERT INTO webhook_endpoints (event_id, url, secret, created_by)
      VALUES (${eventId}, ${checked.url}, ${secret}, ${userId})
      RETURNING id`);
    return { ok: true as const, id: Number(row.id), url: checked.url, secret };
  });
}

// Live endpoints only, without secrets. Returns null to someone outside the
// event's org.
export async function listWebhooks(
  userId: number,
  eventId: number,
): Promise<WebhookSummary[] | null> {
  const db = q();
  const isMember = await db.exec(sql`
    SELECT 1 FROM event_managers
    WHERE event_id = ${eventId} AND user_id = ${userId}`);
  if (!isMember) return null;

  const rows = await db.many<{ id: string; url: string; created_at: Date }>(sql`
    SELECT id, url, created_at FROM webhook_endpoints
    WHERE event_id = ${eventId} AND revoked_at IS NULL
    ORDER BY created_at, id`);
  return rows.map((row) => ({
    id: Number(row.id),
    url: row.url,
    createdAt: row.created_at,
  }));
}

export async function revokeWebhook(
  userId: number,
  eventId: number,
  webhookId: number,
): Promise<boolean> {
  const rows = await q().exec(sql`
    UPDATE webhook_endpoints w SET revoked_at = now()
    WHERE w.id = ${webhookId} AND w.event_id = ${eventId} AND w.revoked_at IS NULL
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = w.event_id AND m.user_id = ${userId})`);
  return rows > 0;
}

// Queues a webhook.test delivery through the outbox, like a real event, so it
// exercises the same signing, SSRF checks and retries. False when the
// endpoint isn't live or the user isn't in the event's org.
export async function sendTestWebhook(
  userId: number,
  eventId: number,
  webhookId: number,
): Promise<boolean> {
  const row = await q().maybe<{ slug: string }>(sql`
    SELECT e.slug FROM webhook_endpoints w
    JOIN events e ON e.id = w.event_id
    WHERE w.id = ${webhookId} AND w.event_id = ${eventId}
      AND w.revoked_at IS NULL AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = e.id AND m.user_id = ${userId})`);
  if (!row) return false;
  await enqueue(getPool(), {
    channel: "webhook",
    kind: "webhook.test",
    payload: {
      endpointId: webhookId,
      type: "webhook.test",
      data: { event: { slug: row.slug, parent: null } },
    },
  });
  return true;
}

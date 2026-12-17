import { createHmac } from "node:crypto";
import dns, { type LookupAddress } from "node:dns";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { q, sql } from "@/lib/db";
import type { OutboxJob } from "@/lib/outbox";
import type { Sender } from "@/lib/outbox-worker";

export const WEBHOOK_TIMEOUT_MS = 10_000;
const USER_AGENT = "hackclub.rsvp-webhooks/1";

// Addresses a webhook must never reach: loopback, private networks, link-local
// (cloud metadata lives at 169.254.169.254), carrier NAT, multicast, reserved.
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  BLOCKED.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED.addSubnet(net, prefix, "ipv6");
}

export function isBlockedAddress(address: string): boolean {
  // IPv4-mapped IPv6 (::ffff:10.0.0.1) is the IPv4 address underneath.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isBlockedAddress(mapped[1]);
  const family = isIP(address);
  if (family === 4) return BLOCKED.check(address, "ipv4");
  if (family === 6) return BLOCKED.check(address, "ipv6");
  return true;
}

class WebhookError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = "WebhookError";
  }
}

type LookupAll = (
  hostname: string,
  callback: (err: Error | null, addresses: LookupAddress[]) => void,
) => void;

const dnsLookupAll: LookupAll = (hostname, callback) =>
  dns.lookup(hostname, { all: true }, callback);

// A drop-in for https.request's `lookup`. Checking here, not before the
// request, means the address we vet is the one we connect to, so DNS can't
// answer differently in between.
export function safeLookup(resolve: LookupAll = dnsLookupAll): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, (err, addresses) => {
      if (err) return callback(err, "");
      if (
        addresses.length === 0 ||
        addresses.some((a) => isBlockedAddress(a.address))
      ) {
        return callback(
          new WebhookError(`${hostname} resolves to a private address`, false),
          "",
        );
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

// Receivers recompute this over `${t}.${body}` with their secret and compare.
export function signWebhook(secret: string, body: string, timestamp: number) {
  const v1 = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

type Post = (
  url: string,
  headers: Record<string, string>,
  body: string,
) => Promise<number>;

const httpsPost: Post = (url, headers, body) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "POST",
        headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
        lookup: safeLookup(),
        timeout: WEBHOOK_TIMEOUT_MS,
      },
      (res) => {
        res.resume(); // The body is ignored; drain it so the socket frees.
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("timeout", () =>
      req.destroy(new WebhookError(`timed out after ${WEBHOOK_TIMEOUT_MS}ms`)),
    );
    req.on("error", reject);
    req.end(body);
  });

export type WebhookDeps = { post: Post; now: () => Date };
const REAL: WebhookDeps = { post: httpsPost, now: () => new Date() };

type WebhookPayload = { endpointId: number; type: string; data: unknown };

// Job payload: { endpointId, type, data }. Signs a fresh timestamp on every
// attempt, so a retry isn't rejected by receivers that check its age.
export function webhookSender(deps: WebhookDeps = REAL): Sender {
  return async (job: OutboxJob) => {
    const payload = job.payload as WebhookPayload;
    const endpoint = await q().maybe<{ url: string; secret: string }>(sql`
      SELECT url, secret FROM webhook_endpoints
      WHERE id = ${payload.endpointId} AND revoked_at IS NULL`);
    if (!endpoint) return; // Revoked or deleted since queueing: nothing to do.

    const now = deps.now();
    const body = JSON.stringify({
      id: `whd_${job.id}`,
      type: payload.type,
      created_at: now.toISOString(),
      data: payload.data,
    });
    const status = await deps.post(
      endpoint.url,
      {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        "Rsvp-Signature": signWebhook(
          endpoint.secret,
          body,
          Math.floor(now.getTime() / 1000),
        ),
      },
      body,
    );
    if (status < 200 || status > 299) {
      throw new WebhookError(`endpoint answered ${status}`);
    }
  };
}

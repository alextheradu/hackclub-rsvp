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
// (cloud metadata lives at 169.254.169.254), carrier NAT, multicast, reserved,
// and the IPv6 ranges that carry an IPv4 address a gateway may pass on to.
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
  ["::", 96], // unspecified, loopback, and IPv4-compatible
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48], // NAT64, local use
  ["2001::", 32], // Teredo
  ["2002::", 16], // 6to4
  ["::ffff:0:0:0", 96], // IPv4-translated
  ["fec0::", 10], // site-local, long retired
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

type Resolver = Pick<dns.promises.Resolver, "resolve4" | "resolve6">;

// Not dns.lookup: that runs on the four threads every lookup in the process
// shares, the database's and Slack's included, and a name whose server never
// answers holds one until the system gives up. A few such endpoints would
// stall them all. These are plain network queries with a deadline of their own.
export function resolveWith(
  resolver: Resolver = new dns.promises.Resolver({ timeout: 2000, tries: 2 }),
): LookupAll {
  return (hostname, callback) => {
    void Promise.allSettled([
      resolver.resolve4(hostname),
      resolver.resolve6(hostname),
    ]).then(([v4, v6]) => {
      const addresses = [
        ...(v4.status === "fulfilled" ? v4.value : []).map((address) => ({
          address,
          family: 4,
        })),
        ...(v6.status === "fulfilled" ? v6.value : []).map((address) => ({
          address,
          family: 6,
        })),
      ];
      // Having only one kind of address is normal; having neither is the error.
      callback(
        addresses.length === 0 && v4.status === "rejected" ? v4.reason : null,
        addresses,
      );
    });
  };
}

const dnsLookupAll = resolveWith();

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

export function httpsPost(
  url: string,
  headers: Record<string, string>,
  body: string,
  request: typeof https.request = https.request,
  timeoutMs = WEBHOOK_TIMEOUT_MS,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
        lookup: safeLookup(),
        // A deadline for the whole thing. The `timeout` option only counts
        // silence, so a server sending a byte now and then never hits it.
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        resolve(res.statusCode ?? 0);
        // Nothing reads the body, and it could go on forever.
        res.destroy();
      },
    );
    req.on("error", (error) =>
      reject(
        error.name === "AbortError"
          ? new WebhookError(`timed out after ${timeoutMs}ms`)
          : error,
      ),
    );
    // An ending with neither an answer nor an error, like a 101.
    req.on("close", () => reject(new WebhookError("closed without answering")));
    req.end(body);
  });
}

export type WebhookDeps = { post: Post; now: () => Date };
const REAL: WebhookDeps = { post: httpsPost, now: () => new Date() };

type WebhookPayload = { endpointId: number; type: string; data: unknown };

// Job payload: { endpointId, type, data }. Signs a fresh timestamp on every
// attempt, so a retry isn't rejected by receivers that check its age.
export function webhookSender(deps: WebhookDeps = REAL): Sender {
  return async (job: OutboxJob) => {
    const payload = job.payload as WebhookPayload;
    const endpoint = await q().maybe<{ url: string; secret: string }>(sql`
      SELECT w.url, w.secret FROM webhook_endpoints w
      LEFT JOIN users maker ON maker.id = w.created_by
      WHERE w.id = ${payload.endpointId} AND w.revoked_at IS NULL
        AND maker.banned_at IS NULL`);
    // Revoked, deleted or its maker banned since queueing: nothing to do.
    if (!endpoint) return;

    const now = deps.now();
    const body = JSON.stringify({
      id: `whd_${job.id}`,
      type: payload.type,
      sent_at: now.toISOString(),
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

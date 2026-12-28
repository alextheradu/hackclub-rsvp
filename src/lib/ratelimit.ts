import { isIP } from "node:net";
import { getPool, q, sql, type Queryable } from "@/lib/db";

export type RateLimitResults = { allowed: boolean; remaining: number };

// Inside a transaction, pass its client: waiting here for a second connection
// while holding the first can hang the whole pool.
export async function hit(
  key: string,
  limit: number,
  windowSeconds: number,
  now: Date = new Date(),
  db: Queryable = getPool(),
): Promise<RateLimitResults> {
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);

  const { count } = await q(db).one<{ count: number }>(sql`
    INSERT INTO rate_limits (key, window_start, count)
    VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
    RETURNING count`);

  return { allowed: count <= limit, remaining: Math.max(limit - count, 0) };
}

export const RATE_LIMIT_MESSAGE =
  "You've been rate-limited. Please wait a minute or more and try again.";

// The longest window is a day.
export async function forgetOldHits(): Promise<number> {
  return q().exec(sql`
    DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'`);
}

// Anyone with IPv6 has at least a /64 to pick addresses from, so all of it
// counts as one visitor.
export function ipKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [left, right = []] = new URL(`http://[${ip}]`).hostname
    .slice(1, -1)
    .split("::")
    .map((half) => half.split(":").filter(Boolean));
  const zeros = Array(8 - left.length - right.length).fill("0");
  return `${[...left, ...zeros, ...right].slice(0, 4).join(":")}::/64`;
}

// Every request reaches the app through the Cloudflare Tunnel, so this header
// is the real visitor. Don't trust it on a server people can reach directly.
export function clientIp(request: Request): string {
  return ipKey(request.headers.get("cf-connecting-ip") ?? "unknown");
}

export function tooManyRequests(retryAfterSeconds = 60): Response {
  return new Response(RATE_LIMIT_MESSAGE, {
    status: 429,
    headers: { "Retry-After": String(retryAfterSeconds) },
  });
}

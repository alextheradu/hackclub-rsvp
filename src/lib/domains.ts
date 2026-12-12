import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { parse } from "tldts";
import {
  CloudflareError,
  cloudflareFromEnv,
  type Cloudflare,
} from "@/lib/cloudflare";
import { q, sql, withTx } from "@/lib/db";
import { rootDomain } from "@/lib/domain";

export type CustomHostResult =
  | { ok: true; host: string }
  | { ok: false; reason: "apex" | "ip" | "reserved" | "format" };

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOSTNAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);

// Organizers CNAME a subdomain they own to domains.<root>. Apex domains can't
// CNAME, IPs and our own hosts must never be attached, and the host must sit
// under a real public suffix so Cloudflare can issue a certificate.
export function validateCustomHost(
  raw: string,
  root: string = rootDomain(),
): CustomHostResult {
  const trimmed = raw.trim().toLowerCase().replace(/\.$/, "");
  if (isIP(trimmed.replace(/^\[(.*)\]$/, "$1"))) {
    return { ok: false, reason: "ip" };
  }

  // domainToASCII silently truncates at "/", so allow only hostname characters
  // (plus non-ASCII for IDNs) before converting.
  if (!trimmed || /[^a-z0-9.\-\u0080-￿]/.test(trimmed)) {
    return { ok: false, reason: "format" };
  }
  const host = domainToASCII(trimmed);
  if (!host || !HOSTNAME.test(host)) return { ok: false, reason: "format" };
  if (host === root || host.endsWith(`.${root}`)) {
    return { ok: false, reason: "reserved" };
  }

  const parsed = parse(host);
  if (!parsed.isIcann || !parsed.domain || parsed.hostname !== host) {
    return { ok: false, reason: "format" };
  }
  if (!parsed.subdomain) return { ok: false, reason: "apex" };
  return { ok: true, host };
}

export type AddDomainResult =
  | { ok: true; id: number; host: string }
  | {
      ok: false;
      reason:
        | Extract<CustomHostResult, { ok: false }>["reason"]
        | "not_found"
        | "event_has_domain"
        | "host_taken"
        | "cap_reached"
        | "cloudflare_error";
    };

export type AddDomainOptions = {
  cloudflare?: Pick<Cloudflare, "createHostname">;
  maxDomains?: number;
  ttlDays?: number;
};

function positiveIntFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

// Cloudflare bills past 100 custom hostnames, so pending + active domains are
// capped. Every add takes the same transaction-scoped advisory lock, which
// serializes the count-then-insert across concurrent requests.
export async function addDomain(
  eventId: number,
  rawHost: string,
  opts: AddDomainOptions = {},
): Promise<AddDomainResult> {
  const valid = validateCustomHost(rawHost);
  if (!valid.ok) return valid;
  const host = valid.host;
  const maxDomains =
    opts.maxDomains ?? positiveIntFromEnv("CF_MAX_DOMAINS", 90);
  const ttlDays = opts.ttlDays ?? positiveIntFromEnv("CF_DOMAIN_TTL_DAYS", 90);

  try {
    return await withTx(async (client): Promise<AddDomainResult> => {
      const db = q(client);
      await db.exec(
        sql`SELECT pg_advisory_xact_lock(hashtext('custom_domains'))`,
      );

      if (!(await db.exec(sql`SELECT 1 FROM events WHERE id = ${eventId}`))) {
        return { ok: false, reason: "not_found" };
      }
      const live = await db.many<{ event_id: string; host: string }>(sql`
        SELECT event_id, host FROM custom_domains
        WHERE status IN ('pending', 'active')
          AND (event_id = ${eventId} OR host = ${host})`);
      if (live.some((row) => Number(row.event_id) === eventId)) {
        return { ok: false, reason: "event_has_domain" };
      }
      if (live.length > 0) return { ok: false, reason: "host_taken" };

      const { count } = await db.one<{ count: number }>(sql`
        SELECT count(*)::int AS count FROM custom_domains
        WHERE status IN ('pending', 'active')`);
      if (count >= maxDomains) return { ok: false, reason: "cap_reached" };

      const row = await db.one<{ id: string }>(sql`
        INSERT INTO custom_domains (event_id, host, status, expires_at)
        VALUES (${eventId}, ${host}, 'pending',
                now() + make_interval(days => ${ttlDays}))
        RETURNING id`);
      const id = Number(row.id);

      // A failure here rolls the row back. If the commit fails after
      // Cloudflare succeeded, the weekly reconcile deletes the orphan.
      const cloudflare = opts.cloudflare ?? cloudflareFromEnv();
      const { id: cfId } = await cloudflare.createHostname(host);
      await db.exec(sql`
        UPDATE custom_domains SET cf_hostname_id = ${cfId} WHERE id = ${id}`);
      return { ok: true, id, host };
    });
  } catch (error) {
    if (error instanceof CloudflareError) {
      console.error(`custom domain ${host}: ${error.message}`);
      return { ok: false, reason: "cloudflare_error" };
    }
    throw error;
  }
}

export type ActiveHost = { eventId: number; slug: string };

// Which event a custom domain serves. Only an active domain that hasn't
// reached its expiry counts: pending ones have no certificate yet, and an
// expired one stops serving right away instead of waiting for the daily job.
export async function lookupActiveHost(
  host: string,
): Promise<ActiveHost | null> {
  const row = await q().maybe<{ event_id: string; slug: string }>(sql`
    SELECT d.event_id, e.slug FROM custom_domains d
    JOIN events e ON e.id = d.event_id
    WHERE d.host = ${host.trim().toLowerCase()}
      AND d.status = 'active' AND d.expires_at > now()`);
  return row ? { eventId: Number(row.event_id), slug: row.slug } : null;
}

export type EventDomain = {
  id: number;
  host: string;
  status: "pending" | "active" | "failed";
  failureReason: string | null;
  createdAt: Date;
  expiresAt: Date;
};

// What the organizer's settings page shows for an event: its live (pending
// or active) domain, or failing that its most recent failed attempt so they
// can see why. A domain they removed, or that expired, shows as none.
export async function getEventDomain(
  eventId: number,
): Promise<EventDomain | null> {
  const row = await q().maybe<{
    id: string;
    host: string;
    status: EventDomain["status"];
    failure_reason: string | null;
    created_at: Date;
    expires_at: Date;
  }>(sql`
    SELECT id, host, status, failure_reason, created_at, expires_at
    FROM custom_domains
    WHERE event_id = ${eventId}
    ORDER BY id DESC
    LIMIT 1`);
  if (!row || (row.status as string) === "removed") return null;
  return {
    id: Number(row.id),
    host: row.host,
    status: row.status,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export type RemoveDomainResult =
  | { ok: true; host: string }
  | { ok: false; reason: "no_domain" | "cloudflare_error" };

// Detaches an event's domain: live ones, and failed attempts the organizer
// wants to clear. Cloudflare goes first and the row is only marked removed
// once that delete succeeds (a 404 counts, the client treats it as gone), so
// a failure leaves the row as it was and removing can simply be tried again.
export async function removeDomain(
  eventId: number,
  opts: { cloudflare?: Pick<Cloudflare, "deleteHostname"> } = {},
): Promise<RemoveDomainResult> {
  const row = await q().maybe<{
    id: string;
    host: string;
    cf_hostname_id: string | null;
  }>(sql`
    SELECT id, host, cf_hostname_id FROM custom_domains
    WHERE event_id = ${eventId} AND status IN ('pending', 'active', 'failed')
    ORDER BY id DESC
    LIMIT 1`);
  if (!row) return { ok: false, reason: "no_domain" };

  if (row.cf_hostname_id) {
    try {
      const cloudflare = opts.cloudflare ?? cloudflareFromEnv();
      await cloudflare.deleteHostname(row.cf_hostname_id);
    } catch (error) {
      if (error instanceof CloudflareError) {
        console.error(`custom domain ${row.host}: ${error.message}`);
        return { ok: false, reason: "cloudflare_error" };
      }
      throw error;
    }
  }

  await q().exec(sql`
    UPDATE custom_domains SET status = 'removed'
    WHERE id = ${row.id} AND status IN ('pending', 'active', 'failed')`);
  return { ok: true, host: row.host };
}

type AddDomainFailure = Extract<AddDomainResult, { ok: false }>["reason"];
type RemoveDomainFailure = Extract<RemoveDomainResult, { ok: false }>["reason"];

// Shown to the organizer in the dashboard.
export const ADD_DOMAIN_MESSAGES: Record<AddDomainFailure, string> = {
  format:
    "That doesn't look like a domain. Try something like rsvp.yourysws.org.",
  apex: "Use a subdomain, like rsvp.yourysws.org. A bare domain can't be pointed here.",
  ip: "Enter a domain name, not an IP address.",
  reserved: "That domain belongs to this site. Use one of your own.",
  not_found: "Event not found.",
  event_has_domain: "This event already has a domain. Remove it first.",
  host_taken: "Another event is already using that domain.",
  cap_reached: "Custom domains are full right now. Try again later.",
  cloudflare_error: "Couldn't set up the domain. Try again in a minute.",
};

export const REMOVE_DOMAIN_MESSAGES: Record<RemoveDomainFailure, string> = {
  no_domain: "This event has no domain to remove.",
  cloudflare_error: "Couldn't remove the domain. Try again in a minute.",
};

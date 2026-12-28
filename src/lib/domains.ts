import { resolveTxt } from "node:dns/promises";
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
import { isAppHost } from "@/lib/hosts";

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
  if (isAppHost(host, root)) {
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
        | "used_before"
        | "cap_reached"
        | "too_many"
        | "cloudflare_error";
    };

export type AddDomainOptions = {
  // Who is adding it, for the limit per person.
  userId?: number;
  cloudflare?: Pick<Cloudflare, "createHostname"> &
    Partial<Pick<Cloudflare, "deleteHostname">>;
  resolveTxt?: (name: string) => Promise<string[][]>;
  maxDomains?: number;
  ttlDays?: number;
};

function positiveIntFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

// Someone else's claim on the host: a live one, or an earlier one that worked.
// A domain often still points here after it expired or was removed, so pointing
// here proves nothing: without this, another organizer could put their event on
// it. A TXT record can only come from whoever runs the domain, so it settles
// both.
async function otherClaim(
  eventId: number,
  host: string,
  lookup: NonNullable<AddDomainOptions["resolveTxt"]>,
): Promise<{ proven: boolean; liveEventId: number | null } | null> {
  const event = await q().maybe<{
    slug: string;
    live: string | null;
    used_before: boolean;
  }>(sql`
    SELECT e.slug,
      (SELECT d.event_id FROM custom_domains d
       WHERE d.host = ${host} AND d.event_id <> e.id
         AND d.status IN ('pending', 'active')) AS live,
      EXISTS (
        SELECT 1 FROM custom_domains d
        LEFT JOIN events o ON o.id = d.event_id
        WHERE d.host = ${host} AND d.activated_at IS NOT NULL
          AND o.org_id IS DISTINCT FROM e.org_id) AS used_before
    FROM events e WHERE e.id = ${eventId}`);
  if (!event || !(event.live || event.used_before)) return null;
  const records = await lookup(`_hackclub-rsvp.${host}`).catch(() => []);
  return {
    proven: records.some((chunks) => chunks.join("").trim() === event.slug),
    liveEventId: event.live === null ? null : Number(event.live),
  };
}

// So that one person can't use up all the slots.
const MAX_PER_PERSON = 10;

// Cloudflare bills past 100 custom hostnames, so pending + active domains are
// capped. Every add takes the same transaction-scoped advisory lock, which
// serializes the count-then-insert across concurrent requests. Cloudflare is
// only called once that is over: it can be slow, and a waiting transaction
// would hold up everyone else's.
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
  const other = await otherClaim(eventId, host, opts.resolveTxt ?? resolveTxt);
  if (other && !other.proven) {
    return { ok: false, reason: other.liveEventId ? "host_taken" : "used_before" };
  }
  if (other?.liveEventId) {
    const removed = await removeDomain(other.liveEventId, {
      cloudflare: opts.cloudflare as RemoveDomainOptions["cloudflare"],
    });
    if (!removed.ok && removed.reason === "cloudflare_error") {
      return { ok: false, reason: "cloudflare_error" };
    }
  }

  const reserved = await withTx(async (client): Promise<AddDomainResult> => {
    const db = q(client);
    await db.exec(sql`SELECT pg_advisory_xact_lock(hashtext('custom_domains'))`);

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

    const { count, theirs } = await db.one<{ count: number; theirs: number }>(
      sql`
        SELECT count(*)::int AS count,
               count(*) FILTER (WHERE created_by = ${opts.userId ?? null})::int AS theirs
        FROM custom_domains WHERE status IN ('pending', 'active')`,
    );
    if (count >= maxDomains) return { ok: false, reason: "cap_reached" };
    if (theirs >= MAX_PER_PERSON) return { ok: false, reason: "too_many" };

    const row = await db.one<{ id: string }>(sql`
      INSERT INTO custom_domains (event_id, host, status, expires_at, created_by)
      VALUES (${eventId}, ${host}, 'pending',
              now() + make_interval(days => ${ttlDays}), ${opts.userId ?? null})
      RETURNING id`);
    return { ok: true, id: Number(row.id), host };
  });
  if (!reserved.ok) return reserved;

  try {
    const cloudflare = opts.cloudflare ?? cloudflareFromEnv();
    const { id: cfId } = await cloudflare.createHostname(host);
    // If this fails, the weekly reconcile deletes the hostname from Cloudflare.
    const saved = await q().exec(sql`
      UPDATE custom_domains SET cf_hostname_id = ${cfId}
      WHERE id = ${reserved.id} AND status = 'pending'`);
    // Removed while Cloudflare was answering, so nothing else would delete it.
    if (!saved) await cloudflare.deleteHostname?.(cfId);
    return reserved;
  } catch (error) {
    await q().exec(sql`DELETE FROM custom_domains WHERE id = ${reserved.id}`);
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
// expired one stops serving right away instead of waiting for the daily job. So
// does one whose organizers are all banned.
export async function lookupActiveHost(
  host: string,
): Promise<ActiveHost | null> {
  const row = await q().maybe<{ event_id: string; slug: string }>(sql`
    SELECT d.event_id, e.slug FROM custom_domains d
    JOIN events e ON e.id = d.event_id
    WHERE d.host = ${host.trim().toLowerCase()}
      AND d.status = 'active' AND d.expires_at > now()
      AND NOT COALESCE((
        SELECT bool_and(u.banned_at IS NOT NULL) FROM event_managers m
        JOIN users u ON u.id = m.user_id
        WHERE m.event_id = d.event_id AND m.role <> 'admin'), false)`);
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

type RemoveDomainOptions = {
  cloudflare?: Pick<Cloudflare, "deleteHostname">;
};

// Detaches an event's domain: live ones, and failed attempts the organizer
// wants to clear. Cloudflare goes first and the row is only marked removed
// once that delete succeeds (a 404 counts, the client treats it as gone), so
// a failure leaves the row as it was and removing can simply be tried again.
export async function removeDomain(
  eventId: number,
  opts: RemoveDomainOptions = {},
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

const PROVE_IT =
  "If it's yours, add a TXT record named _hackclub-rsvp in front of it (like _hackclub-rsvp.rsvp.yourysws.org) with this event's URL name as its value, then try again.";

// Shown to the organizer in the dashboard.
export const ADD_DOMAIN_MESSAGES: Record<AddDomainFailure, string> = {
  format:
    "That doesn't look like a domain. Try something like rsvp.yourysws.org.",
  apex: "Use a subdomain, like rsvp.yourysws.org. A bare domain can't be pointed here.",
  ip: "Enter a domain name, not an IP address.",
  reserved: "That domain belongs to this site. Use one of your own.",
  not_found: "Event not found.",
  event_has_domain: "This event already has a domain. Remove it first.",
  host_taken: `Another event is already using that domain. ${PROVE_IT}`,
  used_before: `Another organizer had that domain before. ${PROVE_IT}`,
  cap_reached: "Custom domains are full right now. Try again later.",
  too_many: `You already added ${MAX_PER_PERSON} domains. Remove one first.`,
  cloudflare_error: "Couldn't set up the domain. Try again in a minute.",
};

export const REMOVE_DOMAIN_MESSAGES: Record<RemoveDomainFailure, string> = {
  no_domain: "This event has no domain to remove.",
  cloudflare_error: "Couldn't remove the domain. Try again in a minute.",
};

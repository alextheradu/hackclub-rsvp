import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  CloudflareError,
  type HostnameStatus,
  type ListedHostname,
} from "@/lib/cloudflare";
import { closePool, getPool } from "@/lib/db";
import { expireAndWarn } from "@/jobs/expire-domains";
import { pollPending } from "@/jobs/poll-domains";
import { reconcile } from "@/jobs/reconcile-domains";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const NOW = new Date("2026-12-01T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await closePool();
});

let eventCount = 0;

async function makeDomain(
  opts: {
    status?: string;
    ageHours?: number;
    cfId?: string | null;
    host?: string;
    // Days from NOW until expiry; negative means already expired.
    expiresInDays?: number;
    // Organizers to add to the event's org.
    members?: number;
  } = {},
): Promise<{ id: number; cfId: string | null }> {
  const pool = getPool();
  eventCount++;
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', $1) RETURNING id",
    [`club-${eventCount}`],
  );
  const event = await pool.query(
    `INSERT INTO events (org_id, slug, title, starts_at, kind)
     VALUES ($1, $2, 'Event', now() + interval '7 days', 'irl') RETURNING id`,
    [org.rows[0].id, `event-${eventCount}`],
  );
  for (let i = 0; i < (opts.members ?? 0); i++) {
    const user = await pool.query(
      "INSERT INTO users (hca_id, email) VALUES ($1, $2) RETURNING id",
      [`ident!${eventCount}-${i}`, `organizer${eventCount}-${i}@example.com`],
    );
    await pool.query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [org.rows[0].id, user.rows[0].id],
    );
  }
  const cfId = opts.cfId === undefined ? randomUUID() : opts.cfId;
  const createdAt = new Date(NOW.getTime() - (opts.ageHours ?? 1) * HOUR);
  const { rows } = await pool.query(
    `INSERT INTO custom_domains
       (event_id, host, cf_hostname_id, status, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, coalesce($6, $5::timestamptz + interval '90 days'))
     RETURNING id`,
    [
      event.rows[0].id,
      opts.host ?? `rsvp${eventCount}.ysws.org`,
      cfId,
      opts.status ?? "pending",
      createdAt,
      opts.expiresInDays === undefined
        ? null
        : new Date(NOW.getTime() + opts.expiresInDays * DAY),
    ],
  );
  return { id: Number(rows[0].id), cfId };
}

async function row(id: number) {
  const { rows } = await getPool().query(
    "SELECT status, activated_at, failure_reason FROM custom_domains WHERE id = $1",
    [id],
  );
  return rows[0];
}

type Reply = HostnameStatus | Error;

function fakeCloudflare(statuses: Record<string, Reply> = {}) {
  const getHostname = vi.fn(async (id: string) => {
    const reply = statuses[id] ?? { status: "pending", sslStatus: null };
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const refreshHostname = vi.fn(async (id: string) => {
    void id;
    return { status: "pending", sslStatus: "pending_validation" };
  });
  const deleteHostname = vi.fn(async (id: string) => {
    void id;
  });
  return { getHostname, refreshHostname, deleteHostname };
}

const ACTIVE = { status: "active", sslStatus: "active" };

function notFound() {
  return new CloudflareError(
    "GET failed with HTTP 404: 1436 Custom hostname not found.",
    404,
    [1436],
    false,
  );
}

function serverError() {
  return new CloudflareError("GET failed with HTTP 500", 500, [], true);
}

describe("pollPending", () => {
  it("activates a domain once the hostname and certificate are both active", async () => {
    const d = await makeDomain();
    const cf = fakeCloudflare({ [d.cfId!]: ACTIVE });
    const result = await pollPending(NOW, cf);
    expect(await row(d.id)).toEqual({
      status: "active",
      activated_at: NOW,
      failure_reason: null,
    });
    expect(result).toMatchObject({ activated: 1, refreshed: 0, failed: 0 });
    expect(cf.refreshHostname).not.toHaveBeenCalled();
    expect(cf.deleteHostname).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: "active", sslStatus: "pending_validation" }],
    [{ status: "pending", sslStatus: "active" }],
    [{ status: "pending", sslStatus: null }],
  ])(
    "keeps a domain pending and asks Cloudflare to re-check when %j",
    async (reply) => {
      const d = await makeDomain();
      const cf = fakeCloudflare({ [d.cfId!]: reply });
      const result = await pollPending(NOW, cf);
      expect((await row(d.id)).status).toBe("pending");
      expect(cf.refreshHostname).toHaveBeenCalledWith(d.cfId);
      expect(cf.deleteHostname).not.toHaveBeenCalled();
      expect(result).toMatchObject({ activated: 0, refreshed: 1, failed: 0 });
    },
  );

  it("still refreshes a domain just under 24 hours old", async () => {
    const d = await makeDomain({ ageHours: 23.9 });
    const cf = fakeCloudflare();
    await pollPending(NOW, cf);
    expect((await row(d.id)).status).toBe("pending");
    expect(cf.refreshHostname).toHaveBeenCalledTimes(1);
  });

  it("deletes a domain pending over 24 hours from Cloudflare, then fails it", async () => {
    const d = await makeDomain({ ageHours: 25 });
    const cf = fakeCloudflare({
      [d.cfId!]: { status: "pending", sslStatus: "pending_validation" },
    });
    const result = await pollPending(NOW, cf);
    expect(cf.deleteHostname).toHaveBeenCalledWith(d.cfId);
    expect(cf.refreshHostname).not.toHaveBeenCalled();
    const after = await row(d.id);
    expect(after.status).toBe("failed");
    expect(after.failure_reason).toContain("24 hours");
    expect(after.failure_reason).toContain("pending_validation");
    expect(result).toMatchObject({ failed: 1 });
  });

  it("activates instead of failing if it went active right at the end", async () => {
    const d = await makeDomain({ ageHours: 30 });
    const cf = fakeCloudflare({ [d.cfId!]: ACTIVE });
    await pollPending(NOW, cf);
    expect((await row(d.id)).status).toBe("active");
    expect(cf.deleteHostname).not.toHaveBeenCalled();
  });

  it("keeps an expired-pending domain pending when the Cloudflare delete fails, to retry next run", async () => {
    const d = await makeDomain({ ageHours: 25 });
    const cf = fakeCloudflare();
    cf.deleteHostname.mockRejectedValueOnce(serverError());
    const result = await pollPending(NOW, cf);
    expect((await row(d.id)).status).toBe("pending");
    expect(result).toMatchObject({ failed: 0, errors: 1 });
  });

  it("fails a domain whose hostname Cloudflare no longer has", async () => {
    const d = await makeDomain();
    const cf = fakeCloudflare({ [d.cfId!]: notFound() });
    const result = await pollPending(NOW, cf);
    const after = await row(d.id);
    expect(after.status).toBe("failed");
    expect(after.failure_reason).toMatch(/no longer exists/i);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect(cf.refreshHostname).not.toHaveBeenCalled();
    expect(result).toMatchObject({ failed: 1 });
  });

  it("leaves a domain alone when Cloudflare errors, and carries on with the rest", async () => {
    const broken = await makeDomain();
    const fine = await makeDomain();
    const cf = fakeCloudflare({
      [broken.cfId!]: serverError(),
      [fine.cfId!]: ACTIVE,
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await pollPending(NOW, cf);
      expect((await row(broken.id)).status).toBe("pending");
      expect((await row(fine.id)).status).toBe("active");
      expect(result).toMatchObject({ activated: 1, errors: 1 });
    } finally {
      error.mockRestore();
    }
  });

  it("only touches pending domains", async () => {
    const active = await makeDomain({ status: "active" });
    const failed = await makeDomain({ status: "failed", ageHours: 48 });
    const removed = await makeDomain({ status: "removed", ageHours: 48 });
    const cf = fakeCloudflare();
    await pollPending(NOW, cf);
    expect(cf.getHostname).not.toHaveBeenCalled();
    expect((await row(active.id)).status).toBe("active");
    expect((await row(failed.id)).status).toBe("failed");
    expect((await row(removed.id)).status).toBe("removed");
  });

  it("fails a stale pending row that never got a Cloudflare id, without calling Cloudflare", async () => {
    const stale = await makeDomain({ cfId: null, ageHours: 25 });
    const fresh = await makeDomain({ cfId: null, ageHours: 1 });
    const cf = fakeCloudflare();
    await pollPending(NOW, cf);
    expect((await row(stale.id)).status).toBe("failed");
    expect((await row(fresh.id)).status).toBe("pending");
    expect(cf.getHostname).not.toHaveBeenCalled();
    expect(cf.deleteHostname).not.toHaveBeenCalled();
  });

  it("doesn't overwrite a domain that was removed while the poll ran", async () => {
    const d = await makeDomain();
    const cf = fakeCloudflare();
    cf.getHostname.mockImplementationOnce(async () => {
      await getPool().query(
        "UPDATE custom_domains SET status = 'removed' WHERE id = $1",
        [d.id],
      );
      return ACTIVE;
    });
    await pollPending(NOW, cf);
    expect((await row(d.id)).status).toBe("removed");
  });
});

async function warnings() {
  const { rows } = await getPool().query(
    "SELECT channel, kind, payload, dedupe_key FROM outbox ORDER BY id",
  );
  return rows;
}

async function warnedAt(id: number): Promise<Date | null> {
  const { rows } = await getPool().query(
    "SELECT warned_at FROM custom_domains WHERE id = $1",
    [id],
  );
  return rows[0].warned_at;
}

describe("expireAndWarn: expiry", () => {
  it("marks an expired domain removed after Cloudflare deletes it", async () => {
    const d = await makeDomain({ status: "active", expiresInDays: -1 });
    const cf = fakeCloudflare();
    const result = await expireAndWarn(NOW, cf);
    expect(cf.deleteHostname).toHaveBeenCalledWith(d.cfId);
    expect((await row(d.id)).status).toBe("removed");
    expect(result).toEqual({ removed: 1, warned: 0, errors: 0 });
  });

  it("keeps the row active when the Cloudflare delete throws", async () => {
    const d = await makeDomain({ status: "active", expiresInDays: -1 });
    const cf = fakeCloudflare();
    cf.deleteHostname.mockRejectedValueOnce(serverError());
    const result = await expireAndWarn(NOW, cf);
    expect((await row(d.id)).status).toBe("active");
    expect(result).toEqual({ removed: 0, warned: 0, errors: 1 });
  });

  it("carries on with the other domains after one delete fails", async () => {
    const bad = await makeDomain({ status: "active", expiresInDays: -1 });
    const good = await makeDomain({ status: "active", expiresInDays: -1 });
    const cf = fakeCloudflare();
    cf.deleteHostname.mockRejectedValueOnce(serverError());
    await expireAndWarn(NOW, cf);
    expect((await row(bad.id)).status).toBe("active");
    expect((await row(good.id)).status).toBe("removed");
  });

  it("expires a domain exactly at its expiry time, and a pending one too", async () => {
    const onTime = await makeDomain({ status: "active", expiresInDays: 0 });
    const pending = await makeDomain({ status: "pending", expiresInDays: -1 });
    await expireAndWarn(NOW, fakeCloudflare());
    expect((await row(onTime.id)).status).toBe("removed");
    expect((await row(pending.id)).status).toBe("removed");
  });

  it("leaves domains that haven't expired, or are already failed or removed", async () => {
    const live = await makeDomain({ status: "active", expiresInDays: 30 });
    const failed = await makeDomain({ status: "failed", expiresInDays: -1 });
    const removed = await makeDomain({ status: "removed", expiresInDays: -1 });
    const cf = fakeCloudflare();
    const result = await expireAndWarn(NOW, cf);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect((await row(live.id)).status).toBe("active");
    expect((await row(failed.id)).status).toBe("failed");
    expect((await row(removed.id)).status).toBe("removed");
    expect(result.removed).toBe(0);
  });

  it("removes an expired row with no Cloudflare id without calling Cloudflare", async () => {
    const d = await makeDomain({
      status: "pending",
      cfId: null,
      expiresInDays: -1,
    });
    const cf = fakeCloudflare();
    await expireAndWarn(NOW, cf);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect((await row(d.id)).status).toBe("removed");
  });
});

describe("expireAndWarn: warning", () => {
  it("queues one email per organizer 10 days before expiry", async () => {
    const d = await makeDomain({
      status: "active",
      expiresInDays: 10,
      members: 2,
    });
    const result = await expireAndWarn(NOW, fakeCloudflare());
    const jobs = await warnings();
    expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      expect(job).toMatchObject({ channel: "email", kind: "domain_expiring" });
      expect(job.payload.domainId).toBe(d.id);
      expect(job.dedupe_key).toBe(
        `domain_expiring:${d.id}:${job.payload.userId}`,
      );
    }
    expect(new Set(jobs.map((j) => j.payload.userId)).size).toBe(2);
    expect(await warnedAt(d.id)).toEqual(NOW);
    expect(result).toEqual({ removed: 0, warned: 1, errors: 0 });
  });

  it("warns once, not twice", async () => {
    await makeDomain({ status: "active", expiresInDays: 5, members: 1 });
    await expireAndWarn(NOW, fakeCloudflare());
    const again = await expireAndWarn(
      new Date(NOW.getTime() + DAY),
      fakeCloudflare(),
    );
    expect(await warnings()).toHaveLength(1);
    expect(again.warned).toBe(0);
  });

  it("doesn't warn more than 10 days out", async () => {
    const d = await makeDomain({
      status: "active",
      expiresInDays: 11,
      members: 1,
    });
    await expireAndWarn(NOW, fakeCloudflare());
    expect(await warnings()).toHaveLength(0);
    expect(await warnedAt(d.id)).toBeNull();
  });

  it("only warns about active domains", async () => {
    await makeDomain({ status: "pending", expiresInDays: 5, members: 1 });
    await makeDomain({ status: "failed", expiresInDays: 5, members: 1 });
    await makeDomain({ status: "removed", expiresInDays: 5, members: 1 });
    await expireAndWarn(NOW, fakeCloudflare());
    expect(await warnings()).toHaveLength(0);
  });

  it("removes an expired domain instead of warning about it", async () => {
    const d = await makeDomain({
      status: "active",
      expiresInDays: -1,
      members: 1,
    });
    await expireAndWarn(NOW, fakeCloudflare());
    expect((await row(d.id)).status).toBe("removed");
    expect(await warnings()).toHaveLength(0);
  });
});

const MINUTE = 60 * 1000;

function listed(
  host: string,
  opts: { id?: string; ageMinutes?: number } = {},
): ListedHostname {
  return {
    id: opts.id ?? randomUUID(),
    host,
    createdAt: new Date(NOW.getTime() - (opts.ageMinutes ?? 60) * MINUTE),
  };
}

function listingCloudflare(hostnames: ListedHostname[]) {
  return {
    listHostnames: vi.fn(async () => hostnames),
    deleteHostname: vi.fn(async (id: string) => {
      void id;
    }),
  };
}

describe("reconcile", () => {
  it("deletes a Cloudflare hostname no row points at", async () => {
    const orphan = listed("gone.ysws.org");
    const cf = listingCloudflare([orphan]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).toHaveBeenCalledWith(orphan.id);
    expect(result).toEqual({ kept: 0, deleted: 1, errors: 0 });
  });

  it("never deletes hostnames under the app's own domain", async () => {
    const cf = listingCloudflare([listed("domains.hackclub.rsvp")]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect(result).toEqual({ kept: 1, deleted: 0, errors: 0 });
  });

  it("keeps hostnames that pending and active domains use", async () => {
    const pending = await makeDomain();
    const active = await makeDomain({ status: "active" });
    const cf = listingCloudflare([
      listed("rsvp-a.ysws.org", { id: pending.cfId! }),
      listed("rsvp-b.ysws.org", { id: active.cfId! }),
    ]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect(result).toEqual({ kept: 2, deleted: 0, errors: 0 });
  });

  it("deletes hostnames left behind by failed and removed domains", async () => {
    const failed = await makeDomain({ status: "failed" });
    const removed = await makeDomain({ status: "removed" });
    const cf = listingCloudflare([
      listed("failed.ysws.org", { id: failed.cfId! }),
      listed("removed.ysws.org", { id: removed.cfId! }),
    ]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ kept: 0, deleted: 2, errors: 0 });
    // Reconcile only cleans Cloudflare; rows are never changed.
    expect((await row(failed.id)).status).toBe("failed");
    expect((await row(removed.id)).status).toBe("removed");
  });

  it("leaves an orphan younger than 10 minutes, and deletes one at exactly 10", async () => {
    const fresh = listed("fresh.ysws.org", { ageMinutes: 9 });
    const ready = listed("ready.ysws.org", { ageMinutes: 10 });
    const cf = listingCloudflare([fresh, ready]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).toHaveBeenCalledTimes(1);
    expect(cf.deleteHostname).toHaveBeenCalledWith(ready.id);
    expect(result).toEqual({ kept: 1, deleted: 1, errors: 0 });
  });

  it("keeps a hostname whose host matches a live row even if the id differs", async () => {
    await makeDomain({ status: "active", host: "rsvp.ysws.org" });
    const cf = listingCloudflare([listed("RSVP.ysws.org")]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect(result.kept).toBe(1);
  });

  it("keeps a hostname with an unreadable creation date", async () => {
    const cf = listingCloudflare([
      { id: randomUUID(), host: "odd.ysws.org", createdAt: new Date("nope") },
    ]);
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).not.toHaveBeenCalled();
    expect(result.kept).toBe(1);
  });

  it("carries on after one delete fails", async () => {
    const first = listed("one.ysws.org");
    const second = listed("two.ysws.org");
    const cf = listingCloudflare([first, second]);
    cf.deleteHostname.mockRejectedValueOnce(serverError());
    const result = await reconcile(NOW, cf);
    expect(cf.deleteHostname).toHaveBeenCalledWith(second.id);
    expect(result).toEqual({ kept: 0, deleted: 1, errors: 1 });
  });

  it("deletes nothing when the Cloudflare listing fails", async () => {
    const cf = listingCloudflare([]);
    cf.listHostnames.mockRejectedValueOnce(serverError());
    await expect(reconcile(NOW, cf)).rejects.toThrow("HTTP 500");
    expect(cf.deleteHostname).not.toHaveBeenCalled();
  });
});

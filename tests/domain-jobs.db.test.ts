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
import { CloudflareError, type HostnameStatus } from "@/lib/cloudflare";
import { closePool, getPool } from "@/lib/db";
import { pollPending } from "@/jobs/poll-domains";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

const NOW = new Date("2026-12-01T12:00:00Z");
const HOUR = 60 * 60 * 1000;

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
  const cfId = opts.cfId === undefined ? randomUUID() : opts.cfId;
  const createdAt = new Date(NOW.getTime() - (opts.ageHours ?? 1) * HOUR);
  const { rows } = await pool.query(
    `INSERT INTO custom_domains
       (event_id, host, cf_hostname_id, status, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '90 days')
     RETURNING id`,
    [
      event.rows[0].id,
      opts.host ?? `rsvp${eventCount}.club.org`,
      cfId,
      opts.status ?? "pending",
      createdAt,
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

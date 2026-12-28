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
import { CloudflareError } from "@/lib/cloudflare";
import { closePool, getPool } from "@/lib/db";
import {
  addDomain,
  getEventDomain,
  lookupActiveHost,
  removeDomain,
} from "@/lib/domains";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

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

async function makeEvents(count: number): Promise<number[]> {
  const pool = getPool();
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const { rows } = await pool.query(
    `INSERT INTO events (org_id, slug, title, starts_at, kind)
     SELECT $1, 'event-' || n, 'Event ' || n, now() + interval '7 days', 'irl'
     FROM generate_series(1, $2::int) AS n
     ORDER BY n
     RETURNING id`,
    [org.rows[0].id, count],
  );
  return rows.map((row) => Number(row.id));
}

// Fills `count` live slots using events from the end of the list.
async function fillLive(eventIds: number[], count: number) {
  const ids = eventIds.slice(-count);
  await getPool().query(
    `INSERT INTO custom_domains (event_id, host, status, expires_at)
     SELECT id, 'rsvp' || id || '.filler.org',
            CASE WHEN id % 2 = 0 THEN 'active' ELSE 'pending' END,
            now() + interval '90 days'
     FROM unnest($1::bigint[]) AS id`,
    [ids],
  );
}

function fakeCloudflare(delayMs = 0) {
  const created: string[] = [];
  const createHostname = vi.fn(async (host: string) => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    created.push(host);
    return { id: randomUUID() };
  });
  return { created, cloudflare: { createHostname } };
}

async function liveCount(): Promise<number> {
  const { rows } = await getPool().query(
    "SELECT count(*)::int AS n FROM custom_domains WHERE status IN ('pending', 'active')",
  );
  return rows[0].n;
}

describe("addDomain", () => {
  it("validates the host, registers it with Cloudflare and stores it pending", async () => {
    const [eventId] = await makeEvents(1);
    const cf = fakeCloudflare();
    const result = await addDomain(eventId, "  RSVP.Ysws.ORG. ", cf);
    expect(result).toEqual({
      ok: true,
      id: expect.any(Number),
      host: "rsvp.ysws.org",
    });
    expect(cf.created).toEqual(["rsvp.ysws.org"]);
    const { rows } = await getPool().query(
      `SELECT event_id, host, status, cf_hostname_id,
              expires_at - created_at AS ttl
       FROM custom_domains`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event_id: String(eventId),
      host: "rsvp.ysws.org",
      status: "pending",
    });
    expect(rows[0].cf_hostname_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows[0].ttl).toMatchObject({ days: 90 });
  });

  it("uses the configured TTL", async () => {
    const [eventId] = await makeEvents(1);
    await addDomain(eventId, "rsvp.ysws.org", {
      ...fakeCloudflare(),
      ttlDays: 30,
    });
    const { rows } = await getPool().query(
      "SELECT expires_at - created_at AS ttl FROM custom_domains",
    );
    expect(rows[0].ttl).toMatchObject({ days: 30 });
  });

  it.each([
    ["ysws.org", "apex"],
    ["1.2.3.4", "ip"],
    ["foo.hackclub.rsvp", "reserved"],
    ["https://rsvp.ysws.org", "format"],
  ])("rejects %j as %s without calling Cloudflare", async (raw, reason) => {
    const [eventId] = await makeEvents(1);
    const cf = fakeCloudflare();
    expect(await addDomain(eventId, raw, cf)).toEqual({ ok: false, reason });
    expect(cf.cloudflare.createHostname).not.toHaveBeenCalled();
    expect(await liveCount()).toBe(0);
  });

  it("rejects an unknown event", async () => {
    const cf = fakeCloudflare();
    expect(await addDomain(999999, "rsvp.ysws.org", cf)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(cf.cloudflare.createHostname).not.toHaveBeenCalled();
  });

  it("rejects a second live domain for the same event", async () => {
    const [eventId] = await makeEvents(1);
    const cf = fakeCloudflare();
    await addDomain(eventId, "rsvp.ysws.org", cf);
    expect(await addDomain(eventId, "rsvp2.ysws.org", cf)).toEqual({
      ok: false,
      reason: "event_has_domain",
    });
    expect(cf.created).toEqual(["rsvp.ysws.org"]);
  });

  it("rejects a host another event is already using", async () => {
    const [a, b] = await makeEvents(2);
    const cf = fakeCloudflare();
    await addDomain(a, "rsvp.ysws.org", cf);
    expect(await addDomain(b, "RSVP.ysws.org", cf)).toEqual({
      ok: false,
      reason: "host_taken",
    });
    expect(cf.created).toEqual(["rsvp.ysws.org"]);
  });

  it("lets a removed domain be added again", async () => {
    const [a, b] = await makeEvents(2);
    const cf = fakeCloudflare();
    await addDomain(a, "rsvp.ysws.org", cf);
    await getPool().query("UPDATE custom_domains SET status = 'removed'");
    expect(await addDomain(b, "rsvp.ysws.org", cf)).toMatchObject({
      ok: true,
    });
    expect(await addDomain(a, "rsvp2.ysws.org", cf)).toMatchObject({
      ok: true,
    });
  });

  it("lets one person add 10 at most, and doesn't count anyone else's", async () => {
    const events = await makeEvents(12);
    const { rows } = await getPool().query(
      "INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@x.co'), ('ident!b', 'b@x.co') RETURNING id",
    );
    const [a, b] = rows.map((row) => Number(row.id));
    await fillLive(events, 10);
    await getPool().query("UPDATE custom_domains SET created_by = $1", [a]);
    const add = (userId: number, n: number) =>
      addDomain(events[n], `rsvp${n}.ysws.org`, {
        ...fakeCloudflare(),
        userId,
      });
    expect(await add(a, 0)).toEqual({ ok: false, reason: "too_many" });
    expect(await add(b, 1)).toMatchObject({ ok: true });
  });

  it("doesn't keep others waiting while Cloudflare is slow", async () => {
    const [a, b] = await makeEvents(2);
    let answer = (_: { id: string }) => {};
    const slow = addDomain(a, "slow.ysws.org", {
      cloudflare: {
        createHostname: () => new Promise((resolve) => (answer = resolve)),
      },
    });
    expect(
      await addDomain(b, "quick.ysws.org", fakeCloudflare()),
    ).toMatchObject({ ok: true });
    await vi.waitFor(() => answer({ id: "cf" }));
    expect(await slow).toMatchObject({ ok: true });
  });

  it("cleans up after a domain removed while Cloudflare was answering", async () => {
    const [a] = await makeEvents(1);
    const deleteHostname = vi.fn(async () => {});
    await addDomain(a, "rsvp.ysws.org", {
      cloudflare: {
        createHostname: async () => {
          await getPool().query("UPDATE custom_domains SET status = 'removed'");
          return { id: "cf-1" };
        },
        deleteHostname,
      },
    });
    expect(deleteHostname).toHaveBeenCalledWith("cf-1");
  });

  describe("a domain another organizer had", () => {
    async function handedOver(activated: boolean) {
      const [a] = await makeEvents(1);
      await addDomain(a, "rsvp.ysws.org", fakeCloudflare());
      await getPool().query(
        "UPDATE custom_domains SET status = 'removed', activated_at = CASE WHEN $1 THEN now() END",
        [activated],
      );
      const { rows } = await getPool().query(
        `WITH org AS (INSERT INTO orgs (name, slug) VALUES ('Other', 'other') RETURNING id)
         INSERT INTO events (org_id, slug, title, starts_at, kind)
         SELECT id, 'theirs', 'Theirs', now() + interval '7 days', 'irl' FROM org RETURNING id`,
      );
      return Number(rows[0].id);
    }
    const txt = (...records: string[][]) => ({
      ...fakeCloudflare(),
      resolveTxt: vi.fn(async () => records),
    });

    it("needs a TXT record from whoever runs it", async () => {
      const b = await handedOver(true);
      for (const opts of [
        txt(),
        txt(["event-1"], ["something else"]),
        {
          ...fakeCloudflare(),
          resolveTxt: async () => {
            throw new Error("ENOTFOUND");
          },
        },
      ]) {
        expect(await addDomain(b, "rsvp.ysws.org", opts)).toEqual({
          ok: false,
          reason: "used_before",
        });
      }
      const proven = txt(["other"], ["the", "irs"]);
      expect(await addDomain(b, "rsvp.ysws.org", proven)).toMatchObject({
        ok: true,
      });
      expect(proven.resolveTxt).toHaveBeenCalledWith(
        "_hackclub-rsvp.rsvp.ysws.org",
      );
    });

    it("still asks once their event is deleted", async () => {
      const b = await handedOver(true);
      await getPool().query("DELETE FROM events WHERE id <> $1", [b]);
      expect(await addDomain(b, "rsvp.ysws.org", txt())).toEqual({
        ok: false,
        reason: "used_before",
      });
    });

    it("lets whoever runs it take it from someone who only claimed it", async () => {
      const b = await handedOver(false);
      await getPool().query("UPDATE custom_domains SET status = 'pending'");
      const cloudflare = {
        ...fakeCloudflare().cloudflare,
        deleteHostname: vi.fn(async () => {}),
      };
      const add = (...records: string[][]) =>
        addDomain(b, "rsvp.ysws.org", {
          cloudflare,
          resolveTxt: async () => records,
        });
      expect(await add(["event-1"])).toEqual({
        ok: false,
        reason: "host_taken",
      });
      expect(await add(["theirs"])).toMatchObject({ ok: true });
      const { rows } = await getPool().query(
        "SELECT event_id::int AS event, status FROM custom_domains ORDER BY id",
      );
      expect(rows.map((row) => row.status)).toEqual(["removed", "pending"]);
      expect(rows[1].event).toBe(b);
    });

    it("asks nothing when they never got it working", async () => {
      const b = await handedOver(false);
      expect(await addDomain(b, "rsvp.ysws.org", txt())).toMatchObject({
        ok: true,
      });
    });
  });

  describe("the live-domain cap", () => {
    it("rejects the 91st live domain", async () => {
      const events = await makeEvents(91);
      await fillLive(events, 90);
      const cf = fakeCloudflare();
      expect(await addDomain(events[0], "rsvp.ysws.org", cf)).toEqual({
        ok: false,
        reason: "cap_reached",
      });
      expect(cf.cloudflare.createHostname).not.toHaveBeenCalled();
      expect(await liveCount()).toBe(90);
    });

    it("admits the 90th live domain", async () => {
      const events = await makeEvents(90);
      await fillLive(events, 89);
      expect(
        await addDomain(events[0], "rsvp.ysws.org", fakeCloudflare()),
      ).toMatchObject({ ok: true });
      expect(await liveCount()).toBe(90);
    });

    it("uses the configured maximum", async () => {
      const events = await makeEvents(3);
      await fillLive(events, 2);
      expect(
        await addDomain(events[0], "rsvp.ysws.org", {
          ...fakeCloudflare(),
          maxDomains: 2,
        }),
      ).toEqual({ ok: false, reason: "cap_reached" });
    });

    it.each(["removed", "failed"])(
      "doesn't count %s domains, so they free a slot",
      async (status) => {
        const events = await makeEvents(91);
        await fillLive(events, 90);
        await getPool().query(
          "UPDATE custom_domains SET status = $1 WHERE event_id = $2",
          [status, events[90]],
        );
        expect(
          await addDomain(events[0], "rsvp.ysws.org", fakeCloudflare()),
        ).toMatchObject({ ok: true });
      },
    );

    it("20 parallel adds at 89 live domains admit exactly 1", async () => {
      const events = await makeEvents(109);
      await fillLive(events, 89);
      const cf = fakeCloudflare(20);
      const results = await Promise.all(
        events
          .slice(0, 20)
          .map((eventId, i) => addDomain(eventId, `rsvp${i}.ysws.org`, cf)),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(
        results.filter((r) => !r.ok && r.reason === "cap_reached"),
      ).toHaveLength(19);
      expect(cf.cloudflare.createHostname).toHaveBeenCalledTimes(1);
      expect(await liveCount()).toBe(90);
    });
  });

  describe("when Cloudflare fails", () => {
    it("leaves no row behind and reports the failure", async () => {
      const [eventId] = await makeEvents(1);
      const createHostname = vi.fn(async () => {
        throw new CloudflareError("POST failed with HTTP 500", 500, [], true);
      });
      expect(
        await addDomain(eventId, "rsvp.ysws.org", {
          cloudflare: { createHostname },
        }),
      ).toEqual({ ok: false, reason: "cloudflare_error" });
      const { rowCount } = await getPool().query(
        "SELECT 1 FROM custom_domains",
      );
      expect(rowCount).toBe(0);
    });

    it("doesn't use up a slot", async () => {
      const events = await makeEvents(90);
      await fillLive(events, 89);
      const failing = vi.fn(async () => {
        throw new CloudflareError("POST failed with HTTP 500", 500, [], true);
      });
      await addDomain(events[0], "rsvp.ysws.org", {
        cloudflare: { createHostname: failing },
      });
      expect(
        await addDomain(events[0], "rsvp.ysws.org", fakeCloudflare()),
      ).toMatchObject({ ok: true });
    });

    it("rethrows errors that aren't from Cloudflare", async () => {
      const [eventId] = await makeEvents(1);
      const createHostname = vi.fn(async () => {
        throw new TypeError("bug");
      });
      await expect(
        addDomain(eventId, "rsvp.ysws.org", {
          cloudflare: { createHostname },
        }),
      ).rejects.toThrow("bug");
    });
  });
});

describe("lookupActiveHost", () => {
  it("stops serving once every organizer is banned", async () => {
    const [event] = await makeEvents(1);
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.ysws.org', 'active', now() + interval '9 days')`,
      [event],
    );
    await getPool().query(
      `WITH u AS (INSERT INTO users (hca_id, email) VALUES ('ident!a', 'a@x.co'), ('ident!b', 'b@x.co') RETURNING id)
       INSERT INTO org_members (org_id, user_id, role)
       SELECT o.id, u.id, 'owner' FROM orgs o, u`,
    );
    const ban = (email: string) =>
      getPool().query("UPDATE users SET banned_at = now() WHERE email = $1", [
        email,
      ]);
    await ban("a@x.co");
    expect(await lookupActiveHost("rsvp.ysws.org")).not.toBeNull();
    await ban("b@x.co");
    expect(await lookupActiveHost("rsvp.ysws.org")).toBeNull();
  });

  async function insertDomain(
    eventId: number,
    host: string,
    status: string,
    expires = "now() + interval '30 days'",
  ) {
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, $2, $3, ${expires})`,
      [eventId, host, status],
    );
  }

  it("finds the event an active domain serves", async () => {
    const [first, second] = await makeEvents(2);
    await insertDomain(first, "rsvp.one.org", "active");
    await insertDomain(second, "rsvp.two.org", "active");
    expect(await lookupActiveHost("rsvp.two.org")).toEqual({
      eventId: second,
      slug: "event-2",
    });
  });

  it("ignores case and surrounding spaces", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "rsvp.ysws.org", "active");
    expect(await lookupActiveHost(" RSVP.Ysws.org ")).toMatchObject({
      eventId,
    });
  });

  it("returns null for a host nobody added", async () => {
    expect(await lookupActiveHost("rsvp.nobody.org")).toBeNull();
    expect(await lookupActiveHost("unknown")).toBeNull();
    expect(await lookupActiveHost("")).toBeNull();
  });

  it.each([["pending"], ["failed"], ["removed"]])(
    "returns null for a %s domain",
    async (status) => {
      const [eventId] = await makeEvents(1);
      await insertDomain(eventId, "rsvp.ysws.org", status);
      expect(await lookupActiveHost("rsvp.ysws.org")).toBeNull();
    },
  );

  it("returns null once an active domain has passed its expiry", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(
      eventId,
      "rsvp.ysws.org",
      "active",
      "now() - interval '1 minute'",
    );
    expect(await lookupActiveHost("rsvp.ysws.org")).toBeNull();
  });

  it("finds the new row after a removed domain is added again", async () => {
    const [first, second] = await makeEvents(2);
    await insertDomain(first, "rsvp.ysws.org", "removed");
    await insertDomain(second, "rsvp.ysws.org", "active");
    expect(await lookupActiveHost("rsvp.ysws.org")).toMatchObject({
      eventId: second,
    });
  });
});

describe("getEventDomain", () => {
  async function insertDomain(
    eventId: number,
    host: string,
    status: string,
    failureReason: string | null = null,
  ) {
    await getPool().query(
      `INSERT INTO custom_domains
         (event_id, host, status, failure_reason, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '90 days')`,
      [eventId, host, status, failureReason],
    );
  }

  it("returns null for an event that never had a domain", async () => {
    const [eventId] = await makeEvents(1);
    expect(await getEventDomain(eventId)).toBeNull();
  });

  it.each([["pending"], ["active"]] as const)(
    "returns the event's %s domain",
    async (status) => {
      const [eventId, other] = await makeEvents(2);
      await insertDomain(other, "rsvp.other.org", "active");
      await insertDomain(eventId, "rsvp.ysws.org", status);
      expect(await getEventDomain(eventId)).toEqual({
        id: expect.any(Number),
        host: "rsvp.ysws.org",
        status,
        failureReason: null,
        createdAt: expect.any(Date),
        expiresAt: expect.any(Date),
      });
    },
  );

  it("returns a failed attempt with its reason", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "rsvp.ysws.org", "failed", "not validated");
    expect(await getEventDomain(eventId)).toMatchObject({
      status: "failed",
      failureReason: "not validated",
    });
  });

  it("returns null once the latest domain was removed", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "old.ysws.org", "failed", "not validated");
    await insertDomain(eventId, "rsvp.ysws.org", "removed");
    expect(await getEventDomain(eventId)).toBeNull();
  });

  it("returns the newest attempt, not an older failed or removed one", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "old.ysws.org", "removed");
    await insertDomain(eventId, "older.ysws.org", "failed", "not validated");
    await insertDomain(eventId, "rsvp.ysws.org", "pending");
    expect(await getEventDomain(eventId)).toMatchObject({
      host: "rsvp.ysws.org",
      status: "pending",
    });
  });
});

describe("removeDomain", () => {
  async function insertDomain(
    eventId: number,
    status: string,
    cfId: string | null = randomUUID(),
    host = "rsvp.ysws.org",
  ) {
    await getPool().query(
      `INSERT INTO custom_domains
         (event_id, host, cf_hostname_id, status, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '90 days')`,
      [eventId, host, cfId, status],
    );
    return cfId;
  }

  async function statuses(eventId: number): Promise<string[]> {
    const { rows } = await getPool().query(
      "SELECT status FROM custom_domains WHERE event_id = $1 ORDER BY id",
      [eventId],
    );
    return rows.map((row) => row.status);
  }

  function deleting(error?: Error) {
    return {
      deleteHostname: vi.fn(async (id: string) => {
        void id;
        if (error) throw error;
      }),
    };
  }

  it.each([["pending"], ["active"]])(
    "deletes a %s domain from Cloudflare, then marks it removed",
    async (status) => {
      const [eventId] = await makeEvents(1);
      const cfId = await insertDomain(eventId, status);
      const cloudflare = deleting();
      expect(await removeDomain(eventId, { cloudflare })).toEqual({
        ok: true,
        host: "rsvp.ysws.org",
      });
      expect(cloudflare.deleteHostname).toHaveBeenCalledWith(cfId);
      expect(await statuses(eventId)).toEqual(["removed"]);
    },
  );

  it("keeps the domain when Cloudflare refuses the delete", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "active");
    const cloudflare = deleting(
      new CloudflareError("DELETE failed with HTTP 500", 500, [], true),
    );
    expect(await removeDomain(eventId, { cloudflare })).toEqual({
      ok: false,
      reason: "cloudflare_error",
    });
    expect(await statuses(eventId)).toEqual(["active"]);
  });

  it("rethrows errors that aren't from Cloudflare, and keeps the domain", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "active");
    const cloudflare = deleting(new TypeError("bug"));
    await expect(removeDomain(eventId, { cloudflare })).rejects.toThrow("bug");
    expect(await statuses(eventId)).toEqual(["active"]);
  });

  it("clears a failed attempt", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "failed");
    expect(await removeDomain(eventId, { cloudflare: deleting() })).toEqual({
      ok: true,
      host: "rsvp.ysws.org",
    });
    expect(await getEventDomain(eventId)).toBeNull();
  });

  it("removes a row with no Cloudflare id without calling Cloudflare", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "pending", null);
    const cloudflare = deleting();
    expect(await removeDomain(eventId, { cloudflare })).toMatchObject({
      ok: true,
    });
    expect(cloudflare.deleteHostname).not.toHaveBeenCalled();
    expect(await statuses(eventId)).toEqual(["removed"]);
  });

  it("reports no domain when there is nothing to remove", async () => {
    const [eventId, other] = await makeEvents(2);
    await insertDomain(other, "active");
    await insertDomain(eventId, "removed", randomUUID(), "old.ysws.org");
    const cloudflare = deleting();
    expect(await removeDomain(eventId, { cloudflare })).toEqual({
      ok: false,
      reason: "no_domain",
    });
    expect(cloudflare.deleteHostname).not.toHaveBeenCalled();
    expect(await statuses(other)).toEqual(["active"]);
  });

  it("frees the event and the host so the domain can be added again", async () => {
    const [eventId] = await makeEvents(1);
    await insertDomain(eventId, "active");
    await removeDomain(eventId, { cloudflare: deleting() });
    expect(
      await addDomain(eventId, "rsvp.ysws.org", fakeCloudflare()),
    ).toMatchObject({ ok: true });
    expect(await statuses(eventId)).toEqual(["removed", "pending"]);
  });
});

import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { authenticateApiKey } from "@/lib/api-keys";
import { closePool, getPool } from "@/lib/db";
import {
  acceptInvites,
  addOrganizer,
  addOrganizerById,
  cancelInvite,
  listOrganizers,
  removeOrganizer,
} from "@/lib/event-organizers";
import { createWebhook } from "@/lib/webhooks";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";
import { makeEventKey } from "./helpers/event-key";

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

async function user(hcaId: string, email: string, name: string | null = null) {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [hcaId, email, name],
  );
  return Number(rows[0].id);
}

function addTo(eventId: number, userId: number, ago = "0 seconds") {
  return getPool().query(
    `INSERT INTO event_organizers (event_id, user_id, created_at)
     VALUES ($1, $2, now() - $3::interval)`,
    [eventId, userId, ago],
  );
}

// Ada owns the org, Admin is a site admin who joined it, Pat runs the
// program, Cy was added to the kickoff sub-RSVP, Out has nothing.
async function seed() {
  const pool = getPool();
  const ada = await user("ident!ada", "ada@example.com", "Ada HCA");
  await pool.query(
    "UPDATE users SET slack_name = 'ada', slack_id = 'U1' WHERE id = $1",
    [ada],
  );
  const admin = await user("ident!admin", "admin@example.com", "Admin");
  const pat = await user("ident!pat", "pat@example.com", "Pat");
  const cy = await user("ident!cy", "cy@example.com", null);
  const out = await user("ident!out", "out@example.com", "Out");
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const orgId = Number(org.rows[0].id);
  await pool.query(
    `INSERT INTO org_members (org_id, user_id, role) VALUES
       ($1, $2, 'owner'), ($1, $3, 'admin')`,
    [orgId, ada, admin],
  );
  const event = async (slug: string, parentId: number | null = null) => {
    const { rows } = await pool.query(
      `INSERT INTO events (org_id, slug, title, kind, parent_id)
       VALUES ($1, $2, 'Event', 'ysws', $3) RETURNING id`,
      [orgId, slug, parentId],
    );
    return Number(rows[0].id);
  };
  const program = await event("program");
  const sub = await event("kickoff", program);
  const other = await event("other-event");
  await addTo(program, pat);
  await addTo(sub, cy);
  return { ada, admin, pat, cy, out, program, sub, other };
}

describe("listOrganizers", () => {
  it("lists the org's organizers, then the program's, then the event's own", async () => {
    const { ada, pat, cy, sub } = await seed();
    const result = await listOrganizers(ada, sub);
    expect(result?.organizers).toEqual([
      {
        userId: ada,
        name: "ada",
        slackId: "U1",
        email: "ada@example.com",
        source: "org",
      },
      {
        userId: pat,
        name: "Pat",
        slackId: null,
        email: "pat@example.com",
        source: "program",
      },
      {
        userId: cy,
        name: null,
        slackId: null,
        email: "cy@example.com",
        source: "event",
      },
    ]);
  });

  it("leaves out site admins", async () => {
    const { ada, admin, program } = await seed();
    const ids = (await listOrganizers(ada, program))?.organizers.map(
      (o) => o.userId,
    );
    expect(ids).not.toContain(admin);
  });

  it("lists someone once, by the widest way in", async () => {
    const { ada, pat, sub } = await seed();
    await addTo(sub, ada);
    await addTo(sub, pat);
    const result = await listOrganizers(ada, sub);
    expect(
      result?.organizers.map((o) => [o.userId, o.source]).slice(0, 2),
    ).toEqual([
      [ada, "org"],
      [pat, "program"],
    ]);
    expect(result?.organizers).toHaveLength(3);
  });

  it("orders people added to the event by when they were added", async () => {
    const { ada, out, other } = await seed();
    const early = await user("ident!early", "early@example.com");
    await addTo(other, out, "1 minute");
    await addTo(other, early, "1 hour");
    const result = await listOrganizers(ada, other);
    expect(
      result?.organizers
        .filter((o) => o.source === "event")
        .map((o) => o.userId),
    ).toEqual([early, out]);
  });

  it("lists pending invites, oldest first", async () => {
    const { cy, sub } = await seed();
    await getPool().query(
      `INSERT INTO event_invites (event_id, email, invited_by, created_at) VALUES
         ($1, 'new@school.org', $2, now()),
         ($1, 'old@school.org', $2, now() - interval '1 hour')`,
      [sub, cy],
    );
    const result = await listOrganizers(cy, sub);
    expect(result?.invites.map((i) => i.email)).toEqual([
      "old@school.org",
      "new@school.org",
    ]);
    expect(result?.invites[0]).toEqual({
      id: expect.any(Number),
      email: "old@school.org",
      createdAt: expect.any(Date),
    });
  });

  it("returns null for someone who can't manage the event", async () => {
    const { out, cy, other } = await seed();
    expect(await listOrganizers(out, other)).toBeNull();
    expect(await listOrganizers(cy, other)).toBeNull();
  });
});

async function invites(eventId: number) {
  const { rows } = await getPool().query(
    "SELECT email, invited_by FROM event_invites WHERE event_id = $1 ORDER BY id",
    [eventId],
  );
  return rows.map((r) => ({ email: r.email, invitedBy: Number(r.invited_by) }));
}

describe("addOrganizer, inviting by email", () => {
  it("saves a pending invite, trimmed, with who sent it", async () => {
    const { ada, other } = await seed();
    expect(await addOrganizer(ada, other, " New@School.org ")).toBe("invited");
    expect(await invites(other)).toEqual([
      { email: "New@School.org", invitedBy: ada },
    ]);
  });

  it("says already for an email that's already invited, any case", async () => {
    const { ada, other } = await seed();
    await addOrganizer(ada, other, "new@school.org");
    expect(await addOrganizer(ada, other, "NEW@school.org")).toBe("already");
    expect(await invites(other)).toHaveLength(1);
  });

  it("rejects something that isn't an email address", async () => {
    const { ada, other } = await seed();
    for (const bad of [
      "",
      "sam",
      "sam@school",
      "sam @school.org",
      `${"a".repeat(250)}@x.org`,
    ]) {
      expect(await addOrganizer(ada, other, bad)).toBe("invalid");
    }
    expect(await invites(other)).toEqual([]);
  });

  it("does nothing for someone who can't manage the event", async () => {
    const { out, cy, other } = await seed();
    expect(await addOrganizer(out, other, "new@school.org")).toBe("not_member");
    // Cy was added to a sub-RSVP, not to this event.
    expect(await addOrganizer(cy, other, "new@school.org")).toBe("not_member");
    expect(await invites(other)).toEqual([]);
  });

  it("stops after 20 adds an hour", async () => {
    const { ada, other } = await seed();
    // 21 real adds could straddle the hour, so fill this hour's and the next one's counters.
    const hour = Math.floor(Date.now() / 3600000) * 3600000;
    for (const start of [hour, hour + 3600000]) {
      await getPool().query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 20)",
        [`add-organizer:user:${ada}`, new Date(start)],
      );
    }
    expect(await addOrganizer(ada, other, "new@school.org")).toBe(
      "rate_limited",
    );
    expect(await invites(other)).toEqual([]);
  });
});

async function verified(hcaId: string, email: string) {
  const id = await user(hcaId, email);
  await getPool().query(
    "UPDATE users SET email_verified = true WHERE id = $1",
    [id],
  );
  return id;
}

async function addedBy(eventId: number, userId: number) {
  const { rows } = await getPool().query(
    "SELECT added_by FROM event_organizers WHERE event_id = $1 AND user_id = $2",
    [eventId, userId],
  );
  return rows.length ? Number(rows[0].added_by) : null;
}

describe("addOrganizer, someone who has signed in", () => {
  it("answers as for anyone, and shows nothing of their account", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "Sam@School.org");
    expect(await addOrganizer(ada, other, "  sam@SCHOOL.org ")).toBe("invited");
    expect(await addOrganizer(ada, other, "no@school.org")).toBe("invited");
    expect(await addedBy(other, sam)).toBeNull();
    const seen = await listOrganizers(ada, other);
    expect(seen?.organizers.map((o) => o.userId)).not.toContain(sam);

    expect(await acceptInvites(sam)).toEqual([other]);
    expect(await addedBy(other, sam)).toBe(ada);
  });
});

describe("addOrganizer, one address over and over", () => {
  async function used(key: string, count: number) {
    const day = Math.floor(Date.now() / 86400000) * 86400000;
    for (const start of [day, day + 86400000])
      await getPool().query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, $3)",
        [key, new Date(start), count],
      );
  }

  it("stops one organizer without stopping the next", async () => {
    const { ada, cy, other, sub } = await seed();
    await used(`invite-email:${ada}:sam@school.org`, 5);
    expect(await addOrganizer(ada, other, "Sam@school.org")).toBe(
      "rate_limited",
    );
    expect(await addOrganizer(ada, other, "pam@school.org")).toBe("invited");
    expect(await addOrganizer(cy, sub, "sam@school.org")).toBe("invited");
  });

  it("stops everyone once an address has had 30 in a day", async () => {
    const { ada, other } = await seed();
    await used("invite-email:sam@school.org", 30);
    expect(await addOrganizer(ada, other, "sam@school.org")).toBe(
      "rate_limited",
    );
  });
});

describe("addOrganizer, someone who can already manage it", () => {
  async function verify(...ids: number[]) {
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = ANY($1)",
      [ids],
    );
  }

  it("says already for someone added to this event before", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    await addOrganizerById(ada, other, sam);
    expect(await addOrganizer(ada, other, "SAM@school.org")).toBe("already");
    expect(await addedBy(other, sam)).toBe(ada);
  });

  it("says already for someone in the event's org", async () => {
    const { ada, other } = await seed();
    await verify(ada);
    expect(await addOrganizer(ada, other, "ada@example.com")).toBe("already");
    expect(await addedBy(other, ada)).toBeNull();
  });

  it("says already for someone running the sub-RSVP's program", async () => {
    const { ada, pat, sub } = await seed();
    await verify(pat);
    expect(await addOrganizer(ada, sub, "pat@example.com")).toBe("already");
    expect(await addedBy(sub, pat)).toBeNull();
  });

  it("invites a site admin who only joined the org to look after it", async () => {
    const { ada, admin, other } = await seed();
    await verify(admin);
    expect(await addOrganizer(ada, other, "admin@example.com")).toBe("invited");
  });
});

async function isAdded(eventId: number, userId: number) {
  const { rows } = await getPool().query(
    "SELECT 1 FROM event_organizers WHERE event_id = $1 AND user_id = $2",
    [eventId, userId],
  );
  return rows.length > 0;
}

describe("addOrganizerById", () => {
  it("adds an account even if its email isn't verified, and tells them", async () => {
    const { ada, out, sub } = await seed();
    expect(await addOrganizerById(ada, sub, out)).toBe("added");
    expect((await listOrganizers(out, sub))?.organizers).toContainEqual(
      expect.objectContaining({ userId: out, source: "event" }),
    );
    const { rows } = await getPool().query(
      "SELECT channel FROM outbox WHERE kind = 'organizer_added' ORDER BY channel",
    );
    expect(rows.map((r) => r.channel)).toEqual(["email", "slack"]);
  });

  it("clears an invite to their email only once that email is verified", async () => {
    const { ada, out, sub } = await seed();
    const invited = async () => {
      const { rows } = await getPool().query("SELECT email FROM event_invites");
      return rows.length;
    };
    expect(await addOrganizer(ada, sub, "OUT@example.com")).toBe("invited");
    expect(await addOrganizerById(ada, sub, out)).toBe("added");
    expect(await invited()).toBe(1);

    await removeOrganizer(ada, sub, out);
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [out],
    );
    expect(await addOrganizerById(ada, sub, out)).toBe("added");
    expect(await invited()).toBe(0);
  });

  it("says already for people with access, and refuses outsiders", async () => {
    const { ada, pat, cy, out, sub, other } = await seed();
    for (const person of [ada, pat, cy])
      expect(await addOrganizerById(ada, sub, person)).toBe("already");
    expect(await addOrganizerById(out, sub, out)).toBe("not_member");
    expect(await addOrganizerById(cy, other, out)).toBe("not_member");
  });

  it("shares the limit with adding by email", async () => {
    const { ada, out, sub } = await seed();
    for (let i = 0; i < 20; i++) await addOrganizer(ada, sub, "nope");
    expect(await addOrganizerById(ada, sub, out)).toBe("rate_limited");
  });
});

describe("removeOrganizer", () => {
  it("removes someone added to the event", async () => {
    const { ada, out, other } = await seed();
    await addTo(other, out);
    expect(await removeOrganizer(ada, other, out)).toBe("ok");
    expect(await isAdded(other, out)).toBe(false);
  });

  it("lets co-organizers remove each other, or leave", async () => {
    const { cy, out, sub } = await seed();
    await addTo(sub, out);
    expect(await removeOrganizer(out, sub, cy)).toBe("ok");
    expect(await removeOrganizer(out, sub, out)).toBe("ok");
    expect(await isAdded(sub, out)).toBe(false);
  });

  it("can't remove access that comes from the org or the program", async () => {
    const { ada, pat, other, sub } = await seed();
    expect(await removeOrganizer(ada, other, ada)).toBe("not_found");
    expect(await removeOrganizer(ada, sub, pat)).toBe("not_found");
    expect(await listOrganizers(pat, sub)).not.toBeNull();
  });

  it("does nothing for someone who can't manage the event", async () => {
    const { cy, out, other } = await seed();
    await addTo(other, out);
    // Cy runs a sub-RSVP, not this event.
    expect(await removeOrganizer(cy, other, out)).toBe("not_member");
    expect(await isAdded(other, out)).toBe(true);
  });
});

describe("removeOrganizer and what they made", () => {
  async function made(userId: number, eventId: number) {
    const { key } = await makeEventKey(eventId, userId);
    const hook = await createWebhook(userId, eventId, "https://example.com/h");
    if (!hook.ok) throw new Error("setup failed");
    return key;
  }

  async function live(eventId: number) {
    const { rows } = await getPool().query(
      `SELECT (SELECT count(*)::int FROM api_keys
               WHERE event_id = $1 AND revoked_at IS NULL) AS keys,
              (SELECT count(*)::int FROM webhook_endpoints
               WHERE event_id = $1 AND revoked_at IS NULL) AS hooks`,
      [eventId],
    );
    return rows[0];
  }

  it("turns off their API keys and webhooks, and nobody else's", async () => {
    const { ada, out, other } = await seed();
    await addTo(other, out);
    const theirs = await made(out, other);
    const adas = await made(ada, other);
    expect(await removeOrganizer(ada, other, out)).toBe("ok");
    expect(await authenticateApiKey(theirs)).toBeNull();
    expect(await authenticateApiKey(adas)).not.toBeNull();
    expect(await live(other)).toEqual({ keys: 1, hooks: 1 });
  });

  it("cancels invites they sent, for its sub-events too", async () => {
    const { ada, pat, program, sub, other } = await seed();
    await addOrganizer(pat, sub, "accomplice@school.org");
    await addOrganizer(ada, sub, "friend@school.org");
    await addOrganizer(ada, other, "third@school.org");
    await removeOrganizer(ada, program, pat);
    expect((await invites(sub)).map((i) => i.email)).toEqual([
      "friend@school.org",
    ]);
    expect(await invites(other)).toHaveLength(1);
  });

  it("does the same when they leave", async () => {
    const { out, other } = await seed();
    await addTo(other, out);
    await made(out, other);
    expect(await removeOrganizer(out, other, out)).toBe("ok");
    expect(await live(other)).toEqual({ keys: 0, hooks: 0 });
  });

  it("leaves their other events alone", async () => {
    const { ada, out, other, program } = await seed();
    await addTo(other, out);
    await addTo(program, out);
    await made(out, program);
    await removeOrganizer(ada, other, out);
    expect(await live(program)).toEqual({ keys: 1, hooks: 1 });
  });

  it("keeps them for someone who still runs it through the org", async () => {
    const { ada, other } = await seed();
    await addTo(other, ada);
    await made(ada, other);
    expect(await removeOrganizer(ada, other, ada)).toBe("ok");
    expect(await live(other)).toEqual({ keys: 1, hooks: 1 });
  });

  // Holds the event's lock in another transaction while `start` runs into it.
  async function during(
    eventId: number,
    sqlText: string,
    params: unknown[],
    start: () => Promise<unknown>,
  ) {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [
        eventId,
      ]);
      await client.query(sqlText, params);
      const waiting = start();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await client.query("COMMIT");
      return await waiting;
    } finally {
      client.release();
    }
  }

  it("won't create a webhook that was waiting on the removal", async () => {
    const { out, other } = await seed();
    await addTo(other, out);
    expect(
      await during(
        other,
        "DELETE FROM event_organizers WHERE event_id = $1 AND user_id = $2",
        [other, out],
        () => createWebhook(out, other, "https://example.com/h"),
      ),
    ).toEqual({ ok: false, reason: "not_member" });
  });

  it("turns off a key that was being created during the removal", async () => {
    const { ada, out, other } = await seed();
    await addTo(other, out);
    await during(
      other,
      `INSERT INTO api_keys (event_id, name, key_hash, prefix, created_by)
       VALUES ($1, 'Mid', 'hash', 'pre', $2)`,
      [other, out],
      () => removeOrganizer(ada, other, out),
    );
    expect(await live(other)).toEqual({ keys: 0, hooks: 0 });
  });
});

describe("cancelInvite", () => {
  async function inviteTo(eventId: number, email: string) {
    const { rows } = await getPool().query(
      "INSERT INTO event_invites (event_id, email) VALUES ($1, $2) RETURNING id",
      [eventId, email],
    );
    return Number(rows[0].id);
  }

  it("cancels a pending invite", async () => {
    const { cy, sub } = await seed();
    const id = await inviteTo(sub, "new@school.org");
    expect(await cancelInvite(cy, sub, id)).toBe("ok");
    expect(await invites(sub)).toEqual([]);
  });

  it("won't touch another event's invite", async () => {
    const { ada, other, sub } = await seed();
    const id = await inviteTo(sub, "new@school.org");
    expect(await cancelInvite(ada, other, id)).toBe("not_found");
    expect(await invites(sub)).toHaveLength(1);
  });

  it("does nothing for someone who can't manage the event", async () => {
    const { out, sub } = await seed();
    const id = await inviteTo(sub, "new@school.org");
    expect(await cancelInvite(out, sub, id)).toBe("not_member");
    expect(await invites(sub)).toHaveLength(1);
  });
});

describe("acceptInvites", () => {
  async function invite(eventId: number, email: string, by: number | null) {
    await getPool().query(
      "INSERT INTO event_invites (event_id, email, invited_by) VALUES ($1, $2, $3)",
      [eventId, email, by],
    );
  }

  it("joins every event that invited the email, any case or spaces", async () => {
    const { ada, cy, other, sub } = await seed();
    await invite(other, "SAM@school.org", ada);
    await invite(sub, "sam@SCHOOL.org", cy);
    const sam = await verified("ident!sam", " Sam@School.org ");
    expect((await acceptInvites(sam)).sort((a, b) => a - b)).toEqual(
      [other, sub].sort((a, b) => a - b),
    );
    expect(await addedBy(other, sam)).toBe(ada);
    expect(await addedBy(sub, sam)).toBe(cy);
    expect(await invites(other)).toEqual([]);
    expect(await invites(sub)).toEqual([]);
  });

  it("leaves other people's invites alone", async () => {
    const { ada, other } = await seed();
    await invite(other, "someone@else.org", ada);
    const sam = await verified("ident!sam", "sam@school.org");
    expect(await acceptInvites(sam)).toEqual([]);
    expect(await invites(other)).toHaveLength(1);
  });

  it("does nothing until their email is verified", async () => {
    const { ada, other } = await seed();
    await invite(other, "sam@school.org", ada);
    const sam = await user("ident!sam", "sam@school.org");
    expect(await acceptInvites(sam)).toEqual([]);
    expect(await isAdded(other, sam)).toBe(false);
    expect(await invites(other)).toHaveLength(1);
  });

  it("gives nothing for an invite whose sender no longer runs the event", async () => {
    const { ada, out, other, sub } = await seed();
    await invite(other, "sam@school.org", out);
    await invite(sub, "sam@school.org", ada);
    const sam = await verified("ident!sam", "sam@school.org");
    expect(await acceptInvites(sam)).toEqual([sub]);
    expect(await isAdded(other, sam)).toBe(false);
  });

  it("does nothing for a banned user", async () => {
    const { ada, other } = await seed();
    await invite(other, "sam@school.org", ada);
    const sam = await verified("ident!sam", "sam@school.org");
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      sam,
    ]);
    expect(await acceptInvites(sam)).toEqual([]);
    expect(await invites(other)).toHaveLength(1);
  });

  it("clears an invite to an event they already run, without counting it", async () => {
    const { ada, pat, sub } = await seed();
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [pat],
    );
    await invite(sub, "pat@example.com", ada);
    expect(await acceptInvites(pat)).toEqual([]);
    expect(await isAdded(sub, pat)).toBe(false);
    expect(await invites(sub)).toEqual([]);
  });

  it("joins an invited site admin for real", async () => {
    const { ada, admin, other } = await seed();
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [admin],
    );
    await invite(other, "admin@example.com", ada);
    expect(await acceptInvites(admin)).toEqual([other]);
    expect(await addedBy(other, admin)).toBe(ada);
  });
});

async function queued(kind: string) {
  const { rows } = await getPool().query(
    "SELECT channel, payload, dedupe_key FROM outbox WHERE kind = $1 ORDER BY channel, id",
    [kind],
  );
  return rows;
}

describe("organizer notifications are queued", () => {
  it("an email and a Slack DM for someone added right away", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    await addOrganizerById(ada, other, sam);
    const payload = { eventId: other, userId: sam, addedBy: ada };
    expect(await queued("organizer_added")).toEqual([
      { channel: "email", payload, dedupe_key: null },
      { channel: "slack", payload, dedupe_key: null },
    ]);
  });

  it("at most twice a day for the same person and event", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    for (let i = 0; i < 4; i++) {
      expect(await addOrganizerById(ada, other, sam)).toBe("added");
      await removeOrganizer(ada, other, sam);
    }
    expect((await queued("organizer_added")).length).toBeLessThanOrEqual(8);
    const { rows } = await getPool().query(
      "SELECT max(count)::int AS most FROM rate_limits WHERE key LIKE 'organizer-added:%'",
    );
    // Four adds, unless midnight UTC fell in between.
    if (rows[0].most === 4)
      expect(await queued("organizer_added")).toHaveLength(4);
  });

  it("an email for a new invite, once", async () => {
    const { ada, other } = await seed();
    await addOrganizer(ada, other, "new@school.org");
    await addOrganizer(ada, other, "NEW@school.org");
    const { rows } = await getPool().query(
      "SELECT id FROM event_invites WHERE event_id = $1",
      [other],
    );
    const inviteId = Number(rows[0].id);
    expect(await queued("organizer_invited")).toEqual([
      {
        channel: "email",
        payload: { inviteId },
        dedupe_key: `organizer_invited:${inviteId}`,
      },
    ]);
  });

  it("nothing for someone who can already manage it", async () => {
    const { ada, other } = await seed();
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [ada],
    );
    await addOrganizer(ada, other, "ada@example.com");
    expect(await queued("organizer_added")).toEqual([]);
  });

  it("an email and a Slack DM for each event joined on sign-in", async () => {
    const { ada, pat, other, sub } = await seed();
    await getPool().query(
      "INSERT INTO event_invites (event_id, email, invited_by) VALUES ($1, 'sam@school.org', $2), ($3, 'pat@example.com', $2)",
      [other, ada, sub],
    );
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [pat],
    );
    const sam = await verified("ident!sam", "sam@school.org");
    await acceptInvites(sam);
    // Pat already runs the sub-RSVP's program: that invite is just cleared.
    await acceptInvites(pat);
    const payload = { eventId: other, userId: sam, addedBy: ada };
    expect(await queued("organizer_added")).toEqual([
      { channel: "email", payload, dedupe_key: null },
      { channel: "slack", payload, dedupe_key: null },
    ]);
  });
});

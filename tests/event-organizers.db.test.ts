import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { addOrganizer, listOrganizers } from "@/lib/event-organizers";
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
  it("adds them right away when their email is verified", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    expect(await addOrganizer(ada, other, "sam@school.org")).toBe("added");
    expect(await addedBy(other, sam)).toBe(ada);
    expect(await invites(other)).toEqual([]);
  });

  it("matches their email whatever its case and spaces", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "Sam@School.org");
    expect(await addOrganizer(ada, other, "  sam@SCHOOL.org ")).toBe("added");
    expect(await addedBy(other, sam)).toBe(ada);
  });

  it("invites instead while their email isn't verified", async () => {
    const { ada, other } = await seed();
    const sam = await user("ident!sam", "sam@school.org");
    expect(await addOrganizer(ada, other, "sam@school.org")).toBe("invited");
    expect(await addedBy(other, sam)).toBeNull();
  });

  it("invites instead when they're banned", async () => {
    const { ada, other } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      sam,
    ]);
    expect(await addOrganizer(ada, other, "sam@school.org")).toBe("invited");
    expect(await addedBy(other, sam)).toBeNull();
  });

  it("drops their pending invite once they can be added", async () => {
    const { ada, other } = await seed();
    await addOrganizer(ada, other, "sam@school.org");
    const sam = await verified("ident!sam", "sam@school.org");
    expect(await addOrganizer(ada, other, "sam@school.org")).toBe("added");
    expect(await addedBy(other, sam)).toBe(ada);
    expect(await invites(other)).toEqual([]);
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
    await addOrganizer(ada, other, "sam@school.org");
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

  it("adds a site admin who only joined the org to look after it", async () => {
    const { ada, admin, other } = await seed();
    await verify(admin);
    expect(await addOrganizer(ada, other, "admin@example.com")).toBe("added");
    expect(await addedBy(other, admin)).toBe(ada);
  });
});

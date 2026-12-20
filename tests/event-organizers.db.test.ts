import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { listOrganizers } from "@/lib/event-organizers";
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
